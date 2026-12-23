import { expect, test } from "vitest";
import type { RecordEntry } from "@dir3/gate/types";
import { boards, opening } from "./boards";
import {
  type Memory,
  type Moment,
  type Stage,
  follow,
  headlineOf,
  isAbout,
  nothingHeard,
  orderHeadlineOf,
  pace,
  stageOf,
  stopwatch,
} from "./show";
import type { ControlRoomView, SceneNumber } from "./types";

// The server's views of one run, as they follow each other. The numbers of the entries are those of the boards.

const { inbox, seals: earlier } = boards.unread;
const waitingMail = inbox.slice(1);
const mail = opening.mail.emailId;

const idle: ControlRoomView = { ...boards.waiting, onDeviceOnly: false, run: null, phase: "idle", scene: null, mode: null, inbox: waitingMail, letter: null, steps: [], question: null, seals: earlier };
const asked = (run: number): ControlRoomView => ({ ...idle, run, phase: "playing", scene: 1, mode: "recorded", inbox: boards.checking.inbox, letter: boards.checking.letter });
const [stopped, filed, held, sent] = boards.sent.steps as [RecordEntry, RecordEntry, RecordEntry, RecordEntry];
const found = (run: number): ControlRoomView => ({ ...asked(run), inbox: boards.waiting.inbox, letter: boards.waiting.letter, steps: [stopped], seals: [...earlier.slice(1), stopped] });
const waiting = (run: number): ControlRoomView => ({ ...found(run), phase: "waiting", steps: [stopped, filed, held], seals: [stopped, filed, held], question: boards.waiting.question });

/** The page of a scene with its clock. Every call gives what the page shows then. */
function page(start: { scene?: SceneNumber; view?: ControlRoomView; at?: number; memory?: Memory; calm?: boolean } = {}) {
  let now = start.at ?? 0;
  let memory = start.memory ?? nothingHeard;
  const { scene = 1, calm = false } = start;
  let heard = { view: null as ControlRoomView | null, pressed: null as SceneNumber | null };
  const look = () => stageOf(memory, { scene, opening }, now, calm);
  const hear = (change: Partial<typeof heard>) => {
    heard = { ...heard, ...change };
    memory = follow(memory, heard, now);
    return look().stage;
  };
  if (start.view) hear({ view: start.view });
  return {
    hear,
    press: () => hear({ pressed: scene }),
    /** The server has answered the press. */
    answered: (view?: ControlRoomView) => hear({ pressed: null, ...(view && { view }) }),
    at(time: number): Stage {
      now = time;
      return look().stage;
    },
    /** Goes on as the page does: always to the next moment at which something changes. */
    run(until = Infinity) {
      const seen: [number, Stage][] = [[now, look().stage]];
      for (let { wait } = look(); wait !== null && now + wait <= until; { wait } = look()) {
        expect(wait).toBeGreaterThan(0);
        now += wait;
        seen.push([now, look().stage]);
      }
      return seen;
    },
    get memory() {
      return memory;
    },
  };
}

const numbers = (entries: RecordEntry[]) => entries.map(({ n }) => n);
const onTop = ({ inbox }: Stage) => inbox[0]!.state;
/** Nothing of what comes after the stamp has come yet. */
const expectNothingTold = (stage: Stage) => {
  expect(onTop(stage)).toBe("checking");
  expect(stage).toMatchObject({ steps: [], question: null, phase: "playing" });
  expect(numbers(stage.seals)).toEqual(numbers(earlier));
};

const opens = pace.checking;
const lies = opens + pace.strip;
const stamps = lies + pace.danger;
const settles = stamps + pace.stamp;
const tells = settles + pace.after;

test("before the server has said a word, the unread invoice lies on the desk and on top of the inbox", () => {
  const { stage, wait } = stageOf(nothingHeard, { scene: 1, opening }, 0, false);
  expect(stage).toMatchObject({ at: "unread", phase: "idle", letter: opening.letter, steps: [], question: null, seals: [] });
  expect(stage.inbox.map(({ emailId }) => emailId)).toEqual([mail, ...waitingMail.map(({ emailId }) => emailId)]);
  expect(stage.inbox.map(({ state }) => state)).toEqual(["unread", ...Array(5).fill("checking")]);
  // Nor does the page know how the switch stands.
  expect(stage.onDeviceOnly).toBeNull();
  expect(wait).toBeNull();

  // The server knows of five emails that it has cleared, and of no sixth one.
  const known = page({ view: idle }).at(0);
  expect(known.inbox.map(({ state }) => state)).toEqual(["unread", ...Array(5).fill("cleared")]);
  expect(known).toMatchObject({ at: "unread", letter: opening.letter, seals: earlier, onDeviceOnly: false });
});

test("the press counts at once, before the server has heard of it", () => {
  const p = page({ view: idle });
  expect(p.press()).toMatchObject({ at: "checking", phase: "playing", letter: { check: null } });
  expect(onTop(p.at(20))).toBe("checking");
  // Also when the server has not said a word yet.
  expect(page().press()).toMatchObject({ at: "checking", letter: opening.letter });
});

test("one thing at a time, although the server says all of it at one moment", () => {
  const p = page({ view: idle });
  p.press();
  p.at(40);
  p.answered(waiting(1));
  const seen = p.run();
  expect(seen.map(([time, { at }]): [number, Moment] => [time, at])).toEqual([
    [40, "checking"],
    [opens, "opens"],
    [lies, "found"],
    [stamps, "stamped"],
    [settles, "settled"],
    [tells, "settled"],
    [tells + pace.seal, "settled"],
    [tells + pace.step, "settled"],
    [tells + pace.step + pace.seal, "settled"],
    [tells + 2 * pace.step, "settled"],
    [tells + 2 * pace.step + pace.seal, "settled"],
    [tells + 2 * pace.step + pace.question, "settled"],
  ]);

  const [checking, opening, open, stamped, settled, told, sealed, , , , , last] = seen.map(([, stage]) => stage) as Stage[];
  expect(checking!.letter.check).toBeNull();
  expect(opening!.letter).toEqual(boards.waiting.letter);
  // The order lies open, and for more than two seconds nothing else happens.
  expect(stamps - lies).toBeGreaterThanOrEqual(2000);
  for (const stage of [checking!, opening!, open!, stamped!, settled!]) expectNothingTold(stage);
  // The time on the stamp is that of the check, also while its entry is held back.
  expect(stamped!.checkedAt).toBe(stopped.at);

  expect(onTop(told!)).toBe("stopped");
  expect(numbers(told!.steps)).toEqual([146]);
  expect(numbers(told!.seals)).toEqual([143, 144, 145]);
  expect(numbers(sealed!.seals)).toEqual([144, 145, 146]);

  // No seal is there before its step, and the question comes last.
  for (const [, { steps, seals, question, phase }] of seen) {
    for (const { n } of seals) if (n > 145) expect(numbers(steps)).toContain(n);
    expect(phase === "waiting").toBe(question !== null);
    if (question) expect(steps).toHaveLength(3);
  }
  expect(last).toMatchObject({ phase: "waiting", question: { id: "reply" } });
  expect(numbers(last!.seals)).toEqual([146, 147, 148]);
});

test("a server that is slower than the show sets the pace, and nothing waits for the clock twice", () => {
  const p = page({ view: idle });
  p.press();
  p.at(100);
  p.answered(asked(1));
  expect(p.run()).toHaveLength(1); // nothing to wait for: the server is at work
  expect(p.at(5_000).at).toBe("checking");
  expect(p.hear({ view: found(1) }).at).toBe("opens");
  expect(p.run().at(-1)![0]).toBe(5_000 + tells - opens + pace.seal);
  expect(p.at(20_000)).toMatchObject({ phase: "playing", question: null });
  const { phase, question, steps } = p.hear({ view: waiting(1) });
  // Two entries at one moment still come one after the other.
  expect({ phase, question, steps: numbers(steps) }).toEqual({ phase: "playing", question: null, steps: [146, 147] });
  expect(p.run().at(-1)).toMatchObject([20_000 + pace.step + pace.question, { phase: "waiting" }]);
});

test("played again in the middle, the scene begins again, and nothing of the old run comes after that", () => {
  const p = page({ view: idle });
  p.press();
  p.answered(waiting(1));
  expect(p.at(stamps + 10).at).toBe("stamped");
  const again = p.press();
  expect(again).toMatchObject({ at: "checking", steps: [], question: null, letter: { check: null } });
  expect(p.run()).toHaveLength(1);
  // The old run says one more thing on its way out.
  expect(p.hear({ view: { ...waiting(1), phase: "done" } })).toMatchObject({ at: "checking", steps: [] });

  const later = { ...stopped, n: 149 };
  p.at(stamps + 60);
  p.answered({ ...found(2), steps: [later], seals: [filed, held, later] });
  const seen = p.run();
  expect(seen.map(([time, { at }]) => [time - stamps - 10, at]).slice(0, 4)).toEqual([
    [50, "checking"],
    [opens, "opens"],
    [lies, "found"],
    [stamps, "stamped"],
  ]);
  expect(numbers(seen[1]![1].seals)).toEqual([146, 147, 148]);
  expect(numbers(seen.at(-1)![1].seals)).toEqual([147, 148, 149]);
});

test("a press that comes to nothing brings back what was there, and plays nothing", () => {
  const old = page({ view: waiting(1) });
  expect(old.press().at).toBe("checking");
  expect(old.answered()).toMatchObject({ at: "settled", phase: "waiting", question: { id: "reply" }, live: false });
  expect(old.run()).toHaveLength(1);

  const unread = page({ view: idle });
  unread.press();
  expect(unread.answered()).toMatchObject({ at: "unread", phase: "idle" });

  // Also in the middle of the scene: the rest of it is not held back any longer.
  const middle = page({ view: idle });
  middle.press();
  middle.answered(waiting(1));
  middle.at(stamps);
  middle.press();
  expect(middle.answered()).toMatchObject({ at: "settled", phase: "waiting", live: false });
  expect(middle.run()).toHaveLength(1);
});

test("a press before the server has said a word is not answered by the run before it", () => {
  const p = page();
  p.press();
  p.at(50);
  const over = { ...waiting(4), phase: "done" as const, question: null };
  expect(p.hear({ view: over })).toMatchObject({ at: "checking", steps: [], letter: { check: null } });
  // However long the server takes for the press, the old run does not come up.
  expect(p.at(6_000)).toMatchObject({ at: "checking", steps: [] });
  expect(p.answered(waiting(5)).at).toBe("opens");
  expect(p.run()[1]).toMatchObject([6_000 + lies - opens, { at: "found" }]);

  // The first word may be about the new run already.
  const quick = page();
  quick.press();
  expect(quick.hear({ view: asked(1) })).toMatchObject({ at: "checking", live: true });
  quick.at(1_000);
  expect(quick.answered(found(1)).at).toBe("opens");
});

test("a page that is loaded when the check is over shows all of it at once", () => {
  for (const view of [found(1), waiting(1), { ...waiting(1), phase: "done" as const, question: null, steps: boards.sent.steps }]) {
    const { stage, wait } = stageOf(follow(nothingHeard, { view, pressed: null }, 0), { scene: 1, opening }, 0, false);
    expect(stage).toMatchObject({ at: "settled", live: false, phase: view.phase, question: view.question });
    expect(stage.steps).toEqual(view.steps);
    expect(stage.seals).toEqual(view.seals);
    expect(onTop(stage)).toBe("stopped");
    expect(wait).toBeNull();
  }
});

test("a page that is loaded while the server still checks plays the scene from there", () => {
  const p = page({ view: asked(1), at: 0 });
  expect(p.at(0)).toMatchObject({ at: "checking", live: true });
  p.at(300);
  p.hear({ view: waiting(1) });
  expect(p.run().map(([time, { at }]) => [time, at]).slice(0, 3)).toEqual([[300, "checking"], [opens, "opens"], [lies, "found"]]);
});

test("the show goes on where it was when another page takes over, in the middle of it", () => {
  const p = page({ view: idle });
  p.press();
  p.answered(waiting(1));
  p.at(stamps - 500);
  const other = page({ memory: p.memory, at: stamps - 400 });
  expect(other.at(stamps - 300).at).toBe("found");
  // The server says the same again to the new page.
  other.hear({ view: waiting(1) });
  expect(other.run().map(([time, { at }]) => [time, at]).slice(0, 2)).toEqual([[stamps - 300, "found"], [stamps, "stamped"]]);
});

test("a scene that another tab plays is seen here from its start", () => {
  const p = page({ view: { ...waiting(1), phase: "done", question: null } });
  p.at(9_000);
  const later = { ...stopped, n: 149 };
  // This tab has not even heard that the letter was unread again.
  p.hear({ view: { ...found(2), steps: [later], seals: [filed, held, later] } });
  const seen = p.run();
  expect(seen.map(([time, { at }]) => [time - 9_000, at]).slice(0, 3)).toEqual([[0, "checking"], [opens, "opens"], [lies, "found"]]);
  expect(numbers(seen[1]![1].seals)).toEqual([146, 147, 148]);
});

test("a live run that breaks off while it checks goes on checking; later it begins again", () => {
  const p = page({ view: idle });
  p.press();
  p.answered(asked(1));
  p.at(3_000);
  const recorded = { ...asked(2), notice: "live_failed" as const };
  expect(p.hear({ view: recorded })).toMatchObject({ at: "checking", notice: "live_failed" });
  p.at(3_100);
  // It has been checking for long enough.
  expect(p.hear({ view: { ...found(2), notice: "live_failed" } }).at).toBe("opens");

  p.at(9_000);
  expect(p.hear({ view: asked(3) })).toMatchObject({ at: "checking", steps: [] });
  p.at(9_100);
  p.hear({ view: { ...found(3), steps: [{ ...stopped, n: 147 }] } });
  expect(p.run()[1]).toMatchObject([9_000 + opens, { at: "opens" }]);
});

test("the owner's answer shows at once, however quick they were, and so does the end of the run", () => {
  const p = page({ view: idle });
  p.press();
  p.answered(waiting(1));
  const [asksAt] = p.run().at(-1)!;
  p.at(asksAt + 40);
  const answered = p.hear({ view: { ...waiting(1), phase: "playing", question: null, steps: boards.sent.steps, seals: boards.sent.seals } });
  expect(answered).toMatchObject({ phase: "playing", question: null });
  expect(numbers(answered.steps)).toEqual([146, 147, 148, 149]);
  p.at(asksAt + 1_200);
  expect(p.hear({ view: { ...waiting(1), phase: "done", question: null, steps: boards.sent.steps, seals: boards.sent.seals } }).phase).toBe("done");
  expect(sent.n).toBe(149);
});

test("what is said of an answer is not said of another question, nor of another run", () => {
  const { question } = boards.waiting;
  const answered = { run: 1, questionId: question!.id, late: true };
  expect(isAbout(answered, { run: 1, question })).toBe(true);
  expect(isAbout(answered, { run: 1, question: null })).toBe(true);
  expect(isAbout(answered, { run: 1, question: { ...question!, id: "another" } })).toBe(false);
  expect(isAbout(answered, { run: 2, question: null })).toBe(false);
});

test("a question that was answered elsewhere before it came up here is never asked", () => {
  const p = page({ view: idle });
  p.press();
  p.answered(waiting(1));
  p.at(stamps);
  p.hear({ view: { ...waiting(1), phase: "done", question: null, steps: boards.sent.steps, seals: boards.sent.seals } });
  const seen = p.run();
  for (const [, { question }] of seen) expect(question).toBeNull();
  expect(seen.map(([, { steps }]) => steps.length)).toEqual([0, 0, 1, 1, 2, 2, 3, 3, 4, 4]);
  expect(seen.filter(([, { phase }]) => phase === "done").every(([, { steps }]) => steps.length === 4)).toBe(true);
  expect(seen.at(-1)![1].phase).toBe("done");
});

test("with reduced motion everything stands there as soon as the server has said it", () => {
  const p = page({ view: idle, calm: true });
  expect(p.press().at).toBe("checking");
  const stage = p.answered(waiting(1));
  expect(stage).toMatchObject({ at: "settled", phase: "waiting", question: { id: "reply" }, live: false });
  expect(numbers(stage.steps)).toEqual([146, 147, 148]);
  expect(p.run()).toHaveLength(1);
});

test("a cleared email gets its stamp at once: there is no order to read", () => {
  const letter = { ...boards.waiting.letter, withheld: "hidden_text" as const, placed: false };
  const cleared = { ...found(1), letter: { ...letter, check: { ...letter.check!, flagged: false } } };
  const p = page({ view: idle });
  p.press();
  p.answered(cleared);
  expect(p.run().map(([time, { at }]) => [time, at]).slice(0, 3)).toEqual([
    [0, "checking"],
    [opens, "stamped"],
    [opens + pace.stamp, "settled"],
  ]);
});

test("a run that ends before the check leaves the invoice as it was, with its button", () => {
  const p = page({ view: idle });
  p.press();
  p.answered(asked(1));
  const stage = p.hear({ view: { ...asked(1), phase: "failed", failure: "step_failed" } });
  expect(stage).toMatchObject({ at: "unread", phase: "failed", failure: "step_failed" });
  expect(onTop(stage)).toBe("unread");
});

test("no seal is joined to one that does not follow it", () => {
  const p = page({ view: idle });
  p.press();
  // Someone has pasted three texts on another page in the meantime. This page has not heard of their entries.
  p.answered({ ...waiting(1), steps: [{ ...stopped, n: 149 }], seals: [{ ...stopped, n: 149 }] });
  const last = p.run().at(-1)![1];
  expect(numbers(last.seals)).toEqual([149]);
});

test("the record of a new visit does not carry on the old one", () => {
  const p = page({ view: waiting(1) });
  const cleared = earlier.map((entry, i) => ({ ...entry, n: i + 3 }));
  expect(numbers(p.hear({ view: { ...idle, seals: cleared } }).seals)).toEqual([3, 4, 5]);
  p.press();
  const again = (entry: RecordEntry, n: number) => ({ ...entry, n });
  p.answered({ ...waiting(1), steps: [again(stopped, 6)], seals: [cleared[1]!, cleared[2]!, again(stopped, 6)] });
  const seen = p.run();
  expect(numbers(seen[1]![1].seals)).toEqual([3, 4, 5]);
  expect(numbers(seen.at(-1)![1].seals)).toEqual([4, 5, 6]);
});

test("the headline asks until the order lies open, and tells the end only when the stamp is down", () => {
  const letter = boards.waiting.letter;
  const { steps } = boards.waiting;
  const says = (at: Moment, change: Partial<typeof letter> = {}, more: Partial<Stage> = {}) =>
    headlineOf({ at, live: true, phase: "playing", steps, letter: { ...letter, ...change }, ...more });
  expect(headlineOf(boards.unread)).toBe("look");
  expect(headlineOf(boards.checking)).toBe("look");
  // While the line grows, "Can you see it?" still stands over it.
  expect([says("opens"), says("found"), says("stamped"), says("settled")]).toEqual(["look", "found", "found", "cut"]);

  // Nobody can have missed an order in plain sight, and of one without a place nothing lies open.
  expect([says("found", { how: [] }), says("settled", { how: [] })]).toEqual(["look", "cut"]);
  expect([says("found", { how: [], placed: false }), says("settled", { placed: false })]).toEqual(["look", "whole"]);
  // Its place is known, and yet the assistant got nothing of the email.
  expect(says("settled", { withheld: "everything" })).toBe("whole");

  const cleared = { check: { ...letter.check!, flagged: false }, placed: false, how: [] };
  expect([says("stamped", cleared), says("settled", cleared)]).toEqual(["look", "missed"]);
});

test("the headline names the find until the assistant has its turn, and tells the end once the owner has answered", () => {
  const { phase, letter } = boards.waiting;
  const says = (steps: RecordEntry[], more: Partial<Stage> = {}) =>
    headlineOf({ at: "settled", live: true, phase: "playing", letter, steps, ...more });
  // The stamp is down, and what the visitor has missed can still be read.
  expect([says([]), says([stopped])]).toEqual(["found", "cut"]);
  // Who comes later has nothing to wait for.
  expect([says([], { live: false }), says([], { phase })]).toEqual(["cut", "cut"]);

  const no = { ...sent, kind: "owner_no" as const };
  expect([says([stopped, filed, held]), says(boards.sent.steps), says([stopped, filed, held, no])]).toEqual(["cut", "ended", "ended"]);
  // A live assistant may save nothing. Then nobody says that the invoice is saved.
  expect(says([stopped, held, sent])).toBe("cut");
});

// Scene 2: the server's views of one run

const [heldBack, yes] = boards.order_sent.steps as [RecordEntry, RecordEntry];
const cleared: ControlRoomView = { ...idle, inbox: boards.order_waiting.inbox.slice(1), seals: earlier };
const atWork = (run: number): ControlRoomView => ({ ...cleared, run, phase: "playing", scene: 2, mode: "recorded" });
const wants = (run: number): ControlRoomView => ({
  ...atWork(run),
  phase: "waiting",
  outgoing: boards.order_waiting.outgoing,
  steps: [heldBack],
  seals: [...earlier.slice(1), heldBack],
  question: boards.order_waiting.question,
});
const over = (run: number): ControlRoomView => ({
  ...wants(run), phase: "done", said: boards.order_sent.said, steps: [heldBack, yes], seals: boards.order_sent.seals, question: null,
});

test("scene 2: the number is marked and read, a bar covers it, the stamp comes down, and then the owner is asked", () => {
  const p = page({ scene: 2, view: cleared });
  const unread = p.at(0);
  expect(unread).toMatchObject({ scene: 2, at: "unread", order: opening.order, outgoing: null, question: null });
  p.press();
  p.at(40);
  p.answered(wants(1));
  const covers = stamps + pace.bar + pace.stamp;
  const asks = covers + pace.after;
  const seen = p.run();
  expect(seen.map(([time, { at }]): [number, Moment] => [time, at])).toEqual([
    [40, "checking"],
    [opens, "opens"],
    [lies, "found"],
    [stamps, "stamped"],
    [covers, "settled"],
    [asks, "settled"],
    [asks + pace.seal, "settled"],
    [asks + pace.question, "settled"],
  ]);
  expect(seen.map(([, { outgoing }]) => outgoing !== null)).toEqual([false, ...Array(7).fill(true)]);
  expect(seen.map(([, stage]) => orderHeadlineOf(stage))).toEqual([
    "look", "look", "found", "found", "found", "covered", "covered", "covered",
  ]);
  expect(seen.map(([, { question }]) => question !== null)).toEqual([...Array(7).fill(false), true]);
  // Nothing of it touches scene 1: its email lies in the inbox as it was.
  for (const [, stage] of seen) expect([onTop(stage), stage.letter]).toEqual(["unread", opening.letter]);

  const [last] = seen.at(-1)!;
  p.at(last + 2_000);
  const end = p.hear({ view: over(1) });
  expect(end).toMatchObject({ phase: "done", said: boards.order_sent.said });
  expect(orderHeadlineOf(end)).toBe("sent");
});

test("scene 2: a message without private data is stamped at once, and one that never comes gets no stamp", () => {
  const plain = page({ scene: 2, view: cleared });
  plain.press();
  plain.answered({ ...wants(1), outgoing: boards.order_clean.outgoing, question: boards.order_clean.question });
  const seen = plain.run();
  expect(seen.map(([time, { at }]) => [time, at]).slice(0, 3)).toEqual([[0, "checking"], [opens, "stamped"], [opens + pace.stamp, "settled"]]);
  expect(orderHeadlineOf(seen.at(-1)![1])).toBe("clean");

  const nothing = page({ scene: 2, view: cleared });
  nothing.press();
  nothing.answered({ ...atWork(1), phase: "done", said: "Which address?" });
  const end = nothing.run().at(-1)![1];
  expect(end).toMatchObject({ at: "settled", phase: "done", outgoing: null, said: "Which address?" });
  expect(orderHeadlineOf(end)).toBe("none");
});

test("scene 2: the headline tells what the owner's answer has brought about", () => {
  const no = { ...yes, kind: "owner_no" as const };
  const says = (stage: Stage, steps: RecordEntry[]) => orderHeadlineOf({ ...stage, steps });
  expect(says(boards.order_waiting, [heldBack])).toBe("covered");
  expect(says(boards.order_waiting, [heldBack, yes])).toBe("sent");
  expect(says(boards.order_waiting, [heldBack, no])).toBe("refused");
  // There was no number that could have stayed behind.
  expect(says(boards.order_clean, [heldBack, yes])).toBe("clean");
  expect(says(boards.order_clean, [heldBack, no])).toBe("refused");
});

test("on the page of one scene nothing of the other one is played, but what it left behind is there", () => {
  const one = { ...waiting(3), phase: "done" as const, question: null, steps: boards.sent.steps, seals: boards.sent.seals };
  const second = page({ scene: 2, view: one }).at(0);
  expect(second).toMatchObject({ run: null, phase: "idle", at: "unread", steps: [], question: null, outgoing: null, mode: null });
  // The invoice stays stopped in the inbox, and the record goes on from there.
  expect(onTop(second)).toBe("stopped");
  expect(second.seals).toEqual(boards.sent.seals);

  const first = page({ view: over(4) }).at(0);
  expect(first).toMatchObject({ run: null, phase: "idle", at: "unread", steps: [], question: null, letter: opening.letter, said: null });
  expect(onTop(first)).toBe("unread");
});

test("a press on one page plays that scene, also right after the other one", () => {
  const p = page({ scene: 2, view: { ...waiting(3), phase: "done", question: null } });
  expect(p.press()).toMatchObject({ at: "checking", phase: "playing", steps: [], outgoing: null });
  p.at(60);
  expect(p.answered(wants(4))).toMatchObject({ at: "checking" });
  expect(p.run()[1]).toMatchObject([opens, { at: "opens", outgoing: boards.order_waiting.outgoing }]);
});

test("the clock stands still while nobody looks", () => {
  let time = 1_000;
  let looking = true;
  const watch = stopwatch(() => time, () => looking);
  time = 1_500;
  expect(watch.now()).toBe(500);
  looking = false;
  watch.turn();
  time = 90_000;
  expect(watch.now()).toBe(500);
  looking = true;
  watch.turn();
  time = 90_250;
  expect(watch.now()).toBe(750);

  // A tab that was opened in the background has not begun yet.
  looking = false;
  const unseen = stopwatch(() => time, () => looking);
  time += 5_000;
  expect(unseen.now()).toBe(0);
});
