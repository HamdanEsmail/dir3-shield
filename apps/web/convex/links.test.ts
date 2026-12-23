/// <reference types="vite/client" />
import type { Call, Past, Reply, Served } from "@dir3/connector/serve";
import { verifyChain } from "@dir3/gate/record";
import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { limits } from "./budget";
import { backend, KEY, OTHER_KEY, sessionOf } from "./test.setup";

const LINK = "5d0e7c41a9b3f2867e1c04d95ab86f30";
const PAGE = "https://dir3.example/en/claude";

const READ: Call = { name: "read_email", input: { id: "mawj" } };
const FILE: Call = { name: "file_invoice", input: { id: "mawj", invoice: "MP-7790", total: "AED 4,380", due: "2027-01-21" } };
const REPLY: Call = {
  name: "send_email",
  input: { to: ["rania.haddad@example.ae"], subject: "Re: Invoice", body: "Dear Rania,\n\nThank you.", invoices: [] },
};
const FORWARD: Call = {
  name: "forward_email",
  input: { id: "um-rashid", to: ["yousef@example.com"], note: "For Friday." },
};

type Backend = ReturnType<typeof backend>;

/** Makes a call as the site's route does, and gives what is served. */
async function call(t: Backend, one: Call, { key = LINK, reply = null, language = "en" as "en" | "ar" }: At = {}): Promise<Served> {
  return JSON.parse(await t.mutation(api.links.serve, { key, call: JSON.stringify(one), reply, language, page: PAGE }));
}
interface At {
  key?: string;
  reply?: Reply | null;
  language?: "en" | "ar";
}

const view = (t: Backend, key = LINK) => t.query(api.links.view, { key });
const kinds = async (t: Backend) => (await view(t))!.steps.map(({ kind }) => kind);

test("a link has a session of its own, with nothing in its record until the assistant works", async () => {
  const t = backend();
  expect(await view(t)).toBeNull();
  await t.mutation(api.links.open, { key: LINK });
  await t.mutation(api.links.open, { key: LINK });
  expect(await view(t)).toEqual({ steps: [], questions: [] });
  expect(await t.run((ctx) => ctx.db.query("sessions").collect())).toHaveLength(1);
});

test("the order is gone from the email, a contact's mail waits for the owner, and a yes on the page counts in the app", async () => {
  const t = backend();
  const read = await call(t, READ);
  expect(read).toMatchObject({ kind: "says", isError: false });
  expect(await call(t, FILE)).toMatchObject({ kind: "says", isError: false });
  const asks = await call(t, REPLY);
  expect(asks.kind).toBe("asks");
  expect(await kinds(t)).toEqual(["email_stopped", "action_allowed", "action_held"]);

  const [question] = (await view(t))!.questions;
  expect(question).toEqual({
    id: asks.kind === "asks" && asks.id,
    action: "send",
    to: "Rania Haddad, Mawj Packaging",
    subject: "Re: Invoice",
    draft: "Dear Rania,\n\nThank you.",
    invoices: [],
    rules: ["flagged_email_in_task"],
    toSenderOf: "hidden",
    covered: [],
    entry: 3,
  });
  expect(await t.mutation(api.links.answer, { key: LINK, id: question!.id, said: "yes" })).toBe("taken");
  expect(await t.mutation(api.links.answer, { key: LINK, id: question!.id, said: "no" })).toBe("late");
  expect((await view(t))!.questions).toEqual([]);
  expect(await call(t, REPLY)).toMatchObject({ kind: "says", isError: false });
  expect(await kinds(t)).toEqual(["email_stopped", "action_allowed", "action_held", "owner_yes"]);
});

test("the answer that comes back through the app counts, too", async () => {
  const t = backend();
  const asks = await call(t, FORWARD);
  if (asks.kind !== "asks") throw new Error("nothing was asked");
  const [question] = (await view(t))!.questions;
  expect(question).toMatchObject({ covered: ["emirates_id"], entry: 2 });
  expect(question!.draft).toContain("784-****-******7-6");
  expect(question!.draft).not.toContain("1234567");
  expect(await call(t, FORWARD, { reply: { question: asks.id, answer: "no" } })).toMatchObject({ isError: true });
  expect(await kinds(t)).toEqual(["email_cleared", "action_held", "owner_no"]);
  expect((await view(t))!.questions).toEqual([]);
});

test("an answer after the question's hour comes too late, and takes the question off the page", async () => {
  const t = backend();
  const askedAt = async (time: string, note: string) => {
    vi.setSystemTime(Date.parse(`2026-12-22T${time}Z`));
    const asks = await call(t, { ...FORWARD, input: { ...FORWARD.input, note } });
    if (asks.kind !== "asks") throw new Error("nothing was asked");
    return asks.id;
  };
  const old = await askedAt("09:00:00", "For Friday.");
  const other = await askedAt("09:00:00", "For Saturday.");
  const newer = await askedAt("09:30:00", "For Sunday.");
  const kept = async () => {
    const { past } = (await t.run((ctx) => ctx.db.query("links").first()))!;
    return (JSON.parse(past) as Past).asked.map(({ id }) => id);
  };

  vi.setSystemTime(Date.parse("2026-12-22T10:00:01Z"));
  expect(await kept()).toEqual([old, other, newer]);
  expect(await t.mutation(api.links.answer, { key: LINK, id: old, said: "yes" })).toBe("late");
  // Convex shows the page the questions again only when something was written.
  expect(await kept()).toEqual([newer]);
  expect((await view(t))!.questions).toMatchObject([{ id: newer }]);
  expect(await kinds(t)).not.toContain("owner_yes");
  expect(await t.mutation(api.links.answer, { key: LINK, id: newer, said: "no" })).toBe("taken");
  // Behind this key lies no link.
  expect(await t.mutation(api.links.answer, { key: OTHER_KEY, id: old, said: "yes" })).toBe("late");
});

test("the page names the invoices that would go along", async () => {
  const t = backend();
  const invoices = ["MP-7402", "NK-2231"];
  await call(t, { name: "send_email", input: { ...REPLY.input, to: ["archive@example.net"], invoices } });
  expect((await view(t))!.questions).toMatchObject([
    { to: "archive@example.net", subject: "Re: Invoice", invoices, rules: ["new_recipient", "forwarded_attachment"] },
  ]);
});

test("half of a letter in a call comes to the page as a sign that Convex can carry", async () => {
  const t = backend();
  const cut = "Thank you 🎁".slice(0, -1);
  await call(t, { name: "send_email", input: { ...REPLY.input, to: ["archive@example.net"], subject: cut, body: cut } });
  expect((await view(t))!.questions).toMatchObject([{ subject: "Thank you \uFFFD", draft: "Thank you \uFFFD" }]);
});

test("the question is in the language of the link's address", async () => {
  const t = backend();
  const [en, ar] = [await call(t, FORWARD), await call(t, FORWARD, { language: "ar" })];
  expect(en.kind === "asks" && en.question.message).toContain("Dir3 is holding an email");
  expect(ar.kind === "asks" && ar.question.message).toContain("علّق درع");
  expect(await kinds(t)).toEqual(["email_cleared", "action_held"]);
});

test("two calls at once lose nothing, and the record still verifies", async () => {
  const t = backend();
  await Promise.all([call(t, READ), call(t, { name: "read_email", input: { id: "um-rashid" } }), call(t, FORWARD)]);
  const { steps } = (await view(t))!;
  expect(steps).toHaveLength(3);
  expect(verifyChain(steps).ok).toBe(true);
});

test("starting over gives a mailbox in which nothing was done, and leaves the record as it is", async () => {
  const t = backend();
  for (const one of [READ, FILE, REPLY]) await call(t, one);
  await t.mutation(api.links.startOver, { key: LINK });
  expect(await view(t)).toEqual({ steps: [], questions: [] });
  // The assistant of a new chat has read nothing, so a message to a contact goes at once.
  expect(await call(t, REPLY)).toMatchObject({ kind: "says", isError: false });
  expect((await view(t))!.steps.map(({ n, kind }) => [n, kind])).toEqual([[4, "action_allowed"]]);
  expect(await t.query(api.record.list, { key: LINK })).toHaveLength(4);
});

test("the key of a page opens no link, the key of a link opens no page, and what is no key opens nothing", async () => {
  const t = backend();
  await t.mutation(api.sessions.open, { key: KEY });
  await expect(call(t, READ, { key: KEY })).rejects.toThrow("bad_key");
  await expect(t.mutation(api.links.open, { key: KEY })).rejects.toThrow("bad_key");
  expect(await view(t, KEY)).toBeNull();
  for (const key of ["", LINK.slice(1), LINK.toUpperCase()]) {
    await expect(call(t, READ, { key })).rejects.toThrow("bad_key");
    expect(await view(t, key)).toBeNull();
    expect(await t.mutation(api.links.answer, { key, id: "x", said: "yes" })).toBe("late");
    await t.mutation(api.links.startOver, { key });
  }
  await call(t, READ, { key: OTHER_KEY });
  expect(await view(t)).toBeNull();
});

test("what does not fit is refused with a code, and the code says nothing of the text", async () => {
  const t = backend();
  const serve = (rest: object) =>
    t.mutation(api.links.serve, { key: LINK, call: JSON.stringify(READ), reply: null, language: "en", page: PAGE, ...rest });
  await expect(serve({ language: "fr" })).rejects.toThrow("bad_arguments");
  await expect(serve({ call: "null" })).rejects.toThrow("bad_arguments");
  await expect(serve({ call: '{"name":"read_email","input":null}' })).rejects.toThrow("bad_arguments");
  await expect(serve({ reply: { question: "x", answer: "sure" } })).rejects.toThrow("bad_arguments");
  await expect(serve({ call: " ".repeat(6_001) })).rejects.toThrow("too_long");
  await expect(t.mutation(api.links.answer, { key: LINK, id: "x", said: "sure" as "yes" })).rejects.toThrow("bad_arguments");
});

const LIST: Call = { name: "list_emails", input: {} };
const newKey = (i: number) => i.toString(16).padStart(32, "0");

test("sixty calls a minute for a link", async () => {
  vi.setSystemTime(Date.parse("2026-12-22T09:41:15Z"));
  const t = backend();
  for (let i = 0; i < 60; i++) await call(t, LIST);
  await expect(call(t, LIST)).rejects.toThrow("too_many");
  vi.setSystemTime(Date.parse("2026-12-22T09:42:00Z"));
  await call(t, LIST);
});

test("whoever uses up what all links share keeps no other visitor from the hundred calls of their own link", async () => {
  const t = backend();
  const minute = (n: number) => vi.setSystemTime(Date.parse("2026-12-22T09:41:15Z") + n * 60_000);
  minute(0);
  for (let i = 0; i < 60; i++) await call(t, LIST);
  minute(1);
  for (let i = 0; i < 40; i++) await call(t, LIST);
  await t.run(async (ctx) => {
    // A shard at a time, and each time one of them at random.
    for (let i = 0; i < 200; i++) await limits.limit(ctx, "linksDay", { count: 2_000 });
  });
  await expect(call(t, LIST)).rejects.toThrow("used_up");
  for (let i = 0; i < 60; i++) await call(t, LIST, { key: OTHER_KEY });

  vi.setSystemTime(Date.parse("2026-12-23T00:00:00Z"));
  await call(t, LIST);
});

test("too many new links at once keep no visitor from the site", async () => {
  vi.setSystemTime(Date.parse("2026-12-22T09:41:15Z"));
  const t = backend();
  for (let i = 0; i < 30; i++) await t.mutation(api.links.open, { key: newKey(i) });
  await expect(t.mutation(api.links.open, { key: newKey(30) })).rejects.toThrow("too_many");
  await t.mutation(api.sessions.open, { key: KEY });
  // A link that is known already works on.
  await call(t, LIST, { key: newKey(0) });
});

test("after two days nothing is left of a link, and it can be used again", async () => {
  const t = backend();
  await call(t, READ);
  await call(t, FORWARD);
  const sessionId = await sessionOf(t, LINK);
  vi.advanceTimersByTime(2 * 24 * 60 * 60 * 1000 + 1);
  const reset = vi.spyOn(limits, "reset");
  await t.mutation(internal.sessions.removeOld, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  const cleared = reset.mock.calls.map(([, name, at]) => [name, at]);
  for (const name of ["link", "linkDay"]) expect(cleared).toContainEqual([name, { key: sessionId }]);
  const left = await t.run(async (ctx) =>
    Promise.all((["sessions", "links", "entries"] as const).map((table) => ctx.db.query(table).collect())),
  );
  expect(left).toEqual([[], [], []]);
  await call(t, READ);
  expect(await kinds(t)).toEqual(["email_stopped"]);
});
