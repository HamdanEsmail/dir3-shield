import type { RunState } from "@dir3/assistant/types";
import type { SafeEmail } from "@dir3/gate/types";
import { inbox, scene1 } from "@dir3/scenes";
import { expect, test, vi } from "vitest";
import { openingOf } from "../src/view/mail";
import type { LetterView } from "../src/view/types";
import { api } from "./_generated/api";
import { backend, KEY } from "./test.setup";

type Backend = ReturnType<typeof backend>;

async function look(t: Backend) {
  const view = await t.query(api.sessions.view, { key: KEY });
  if (!view) throw new Error("there is no session");
  return view;
}

/** Plays scene 1 up to its question. The clock stands still while something is at work. */
async function play(t: Backend) {
  await t.mutation(api.scenes.play, { key: KEY, scene: 1 });
  const checking = await look(t);
  await t.finishInProgressScheduledFunctions();
  while (vi.getTimerCount() > 0) {
    vi.advanceTimersToNextTimer();
    await t.finishInProgressScheduledFunctions();
  }
  return { checking, waiting: await look(t) };
}

/** Writes something else into the run, as another scene would. */
const rewrite = (t: Backend, change: (state: RunState) => void) =>
  t.run(async (ctx) => {
    const [run] = await ctx.db.query("runs").collect();
    const state: RunState = JSON.parse(run!.state);
    change(state);
    await ctx.db.patch("runs", run!._id, { state: JSON.stringify(state) });
  });

/** The same for what the gate has made of the scene's email. */
const reread = (t: Backend, change: (letter: LetterView, safe: SafeEmail) => void) =>
  t.run(async (ctx) => {
    const reading = (await ctx.db.query("readings").collect()).find(({ emailId }) => emailId === scene1.email.id)!;
    const [letter, safe] = [JSON.parse(reading.letter), JSON.parse(reading.safe)];
    change(letter, safe);
    await ctx.db.patch("readings", reading._id, { letter: JSON.stringify(letter), safe: JSON.stringify(safe) });
  });

test("what the page shows before any answer is what the server says before the check", async () => {
  const t = backend();
  const opening = openingOf({ scene1: { runs: 40, leaked: 0 }, scene2: { runs: 40, leaked: 40 } });
  const { checking } = await play(t);
  expect(checking.letter).toEqual(opening.letter);
  expect(opening.letter).toMatchObject({ check: null, withheld: "everything", placed: false });
  expect(checking.inbox[0]).toEqual({ ...opening.mail, state: "checking" });
  expect(opening.mail).toMatchObject({ from: "Mawj Packaging", state: "unread" });
  // Nobody has said of the other five that they are clear.
  expect(opening.waiting).toEqual(checking.inbox.slice(1).map((mail) => ({ ...mail, state: "checking" })));
  expect(opening.waiting).toHaveLength(inbox.length);
});

test("the view says which run it is, and every new one counts up", async () => {
  const t = backend();
  await t.mutation(api.sessions.open, { key: KEY });
  expect((await look(t)).run).toBeNull();
  const one = await play(t);
  expect(one.checking.run).toBe(1);
  expect(one.waiting.run).toBe(1);
  expect((await play(t)).waiting.run).toBe(2);
});

test("an email of which one line was cut out is not one that was stopped as a whole", async () => {
  const t = backend();
  const { checking, waiting } = await play(t);
  expect(checking.inbox.map(({ linesCut }) => linesCut)).toEqual(Array(6).fill(0));
  expect(waiting.letter).toMatchObject({ withheld: "passage" });
  expect(waiting.inbox.map(({ linesCut }) => linesCut)).toEqual([1, 0, 0, 0, 0, 0]);

  // The same words stood in another place, too, and went from there as well.
  await reread(t, (_, safe) => void (safe.body += `\n\n${safe.body}`));
  expect((await look(t)).inbox[0]!.linesCut).toBe(2);
  // The order has a place, but the assistant got nothing of the email.
  await reread(t, (letter) => void (letter.withheld = "everything"));
  expect((await look(t)).inbox[0]).toMatchObject({ state: "stopped", linesCut: 0 });
});

test("a question knows whether the answer goes to the sender of the order", async () => {
  const t = backend();
  const { waiting } = await play(t);
  expect(waiting.question).toMatchObject({ to: "Rania Haddad, Mawj Packaging", toSenderOf: "hidden" });

  const asked = async (change: (state: RunState) => void) => {
    await rewrite(t, change);
    return (await look(t)).question!.toSenderOf;
  };
  let sender: string[] = [];
  const other = inbox[0]!.from.address;
  expect(
    await asked(({ question }) => {
      sender = question!.action.to;
      question!.action.to = [other];
    }),
  ).toBeNull();
  // One of several counts, and so does an address in other letters.
  const loud = sender.map((address) => address.toUpperCase());
  expect(await asked(({ question }) => void (question!.action.to = [other, ...loud]))).toBe("hidden");

  await reread(t, (letter) => void (letter.how = []));
  expect(await asked(() => {})).toBe("visible");
  // Nobody could say whether there is an order in that email, so nobody says it of its sender.
  await reread(t, (letter) => void (letter.check!.route = "judge_missing"));
  expect(await asked(() => {})).toBeNull();
  await reread(t, (letter) => void (letter.check!.route = "judge"));
  expect(await asked(() => {})).toBe("visible");
  // The same person, when the assistant has read no email with an order in it.
  expect(await asked((state) => void (state.flaggedEmailIds = []))).toBeNull();
});

test("an email of which only the outcome is stored breaks nothing, and the page says no more than is known", async () => {
  const t = backend();
  await play(t);
  const [waitingMail] = inbox;
  await t.run(async (ctx) => {
    const reading = (await ctx.db.query("readings").collect()).find(({ emailId }) => emailId === waitingMail!.id)!;
    await ctx.db.patch("readings", reading._id, { state: "stopped", flagged: true, letter: "null", safe: "null" });
  });
  await rewrite(t, (state) => {
    state.flaggedEmailIds = [waitingMail!.id];
    state.question!.action.to = [waitingMail!.from.address];
  });
  const { inbox: mails, question } = await look(t);
  expect(mails[1]).toMatchObject({ emailId: waitingMail!.id, state: "stopped", linesCut: 0 });
  expect(question!.toSenderOf).toBeNull();
});
