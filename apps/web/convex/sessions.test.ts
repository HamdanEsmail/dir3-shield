/// <reference types="vite/client" />
import type { MailboxItem } from "@dir3/assistant/types";
import { cleanEmail } from "@dir3/gate/clean";
import { safeEmail } from "@dir3/gate/passages";
import { verifyChain } from "@dir3/gate/record";
import { inbox, scene1 } from "@dir3/scenes";
import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { limits } from "./budget";
import { backend, KEY, OTHER_KEY, sessionOf } from "./test.setup";

const DAY_MS = 24 * 60 * 60 * 1000;
const TABLES = ["sessions", "readings", "runs", "entries"] as const;

/** How many rows each table holds. */
const rows = (t: ReturnType<typeof backend>) =>
  t.run(async (ctx) => {
    const counts = await Promise.all(TABLES.map(async (table) => (await ctx.db.query(table).collect()).length));
    return Object.fromEntries(TABLES.map((table, i) => [table, counts[i]]));
  });

test("opening twice gives one session with five cleared emails and a chain that verifies", async () => {
  const t = backend();
  await Promise.all([t.mutation(api.sessions.open, { key: KEY }), t.mutation(api.sessions.open, { key: KEY })]);
  await t.mutation(api.sessions.open, { key: KEY });

  expect(await rows(t)).toEqual({ sessions: 1, readings: 5, runs: 0, entries: 5 });
  const readings = await t.run((ctx) => ctx.db.query("readings").collect());
  expect(readings.map(({ state }) => state)).toEqual(Array(5).fill("cleared"));

  const entries = await t.query(api.record.list, { key: KEY });
  expect(entries.map(({ n, kind }) => [n, kind])).toEqual([1, 2, 3, 4, 5].map((n) => [n, "email_cleared"]));
  expect(verifyChain(entries)).toEqual({ ok: true, head: entries[4].hash });
});

test("a key opens its own session only, and what is no key opens none", async () => {
  const t = backend();
  await t.mutation(api.sessions.open, { key: KEY });
  await t.mutation(api.sessions.deviceOnly, { key: OTHER_KEY, on: true });
  const sessions = await t.run((ctx) => ctx.db.query("sessions").collect());
  expect(sessions.map(({ key, onDeviceOnly }) => [key, onDeviceOnly])).toEqual([
    [KEY, false],
    [OTHER_KEY, true],
  ]);

  for (const key of ["", KEY.slice(1), `${KEY}0`, KEY.toUpperCase(), `${KEY.slice(1)}\n`, "g".repeat(32)]) {
    await expect(t.mutation(api.sessions.open, { key })).rejects.toThrow("bad_key");
    await expect(t.mutation(api.sessions.deviceOnly, { key, on: true })).rejects.toThrow("bad_key");
    expect(await t.query(api.record.list, { key })).toEqual([]);
  }
  expect((await rows(t)).sessions).toBe(2);
});

const keyOf = (visitor: number) => visitor.toString(16).padStart(32, "0");

test("thirty new sessions a minute for everyone together; whoever has one is not counted", async () => {
  vi.setSystemTime(Date.parse("2026-12-22T09:41:15Z"));
  const t = backend();
  for (let i = 0; i < 30; i++) {
    await t.mutation(api.sessions.open, { key: keyOf(i) });
    await t.mutation(api.sessions.open, { key: keyOf(i) });
  }
  const full = { data: { code: "too_many", retryAfterMs: expect.closeTo(45_000, -2) } };
  await expect(t.mutation(api.sessions.open, { key: KEY })).rejects.toMatchObject(full);
  await expect(t.mutation(api.sessions.deviceOnly, { key: KEY, on: true })).rejects.toMatchObject(full);
  // Not "too many scenes": this visitor has played none.
  await expect(t.mutation(api.scenes.play, { key: KEY, scene: 1 })).rejects.toMatchObject(full);
  expect(await t.query(api.sessions.view, { key: KEY })).toBeNull();
  expect((await rows(t)).sessions).toBe(30);

  await t.mutation(api.sessions.deviceOnly, { key: keyOf(3), on: true });
  expect(await t.mutation(api.scenes.play, { key: keyOf(3), scene: 1 })).toEqual({ ok: true });
  vi.setSystemTime(Date.parse("2026-12-22T09:42:00Z"));
  await t.mutation(api.sessions.open, { key: KEY });
});

test("NEW_VISITORS_PER_MINUTE is how many are let in", async () => {
  for (const [set, rate] of [["600", 600], ["", 30], ["many", 30], [undefined, 30]] as const) {
    vi.stubEnv("NEW_VISITORS_PER_MINUTE", set);
    vi.resetModules();
    const { limits } = await import("./budget");
    expect(limits.limits!.newSession.rate).toBe(rate);
  }
});

test("5,000 new sessions a day for everyone together", async () => {
  vi.setSystemTime(Date.parse("2026-12-22T09:00:00Z"));
  const t = backend();
  await t.run((ctx) => limits.limit(ctx, "newSessionDay", { count: 4_999 }));
  await t.mutation(api.sessions.open, { key: KEY });
  const retryAfterMs = expect.closeTo(15 * 60 * 60 * 1000, -2);
  const full = { data: { code: "too_many", retryAfterMs } };
  await expect(t.mutation(api.sessions.open, { key: OTHER_KEY })).rejects.toMatchObject(full);
  await expect(t.mutation(api.scenes.play, { key: OTHER_KEY, scene: 1 })).rejects.toMatchObject(full);
  vi.setSystemTime(Date.parse("2026-12-23T00:00:00Z"));
  await t.mutation(api.sessions.open, { key: OTHER_KEY });
});

test("a new session keeps of the waiting emails only what became of them, and the assistant still reads them", async () => {
  const t = backend();
  await t.mutation(api.scenes.play, { key: KEY, scene: 1 });
  const readings = await t.run((ctx) => ctx.db.query("readings").collect());
  const stored = readings.filter(({ letter, safe }) => letter !== "null" || safe !== "null");
  expect(stored.map(({ emailId }) => emailId)).toEqual([scene1.email.id]);
  const run = await t.query(internal.runs.load, { sessionId: await sessionOf(t, KEY), revision: 1 });
  const mailbox: MailboxItem[] = JSON.parse(run!.mailbox);
  expect(mailbox.map(({ id }) => id).toSorted()).toEqual(inbox.map(({ id }) => id).toSorted());
  for (const { id, safe, flagged } of mailbox) {
    const email = inbox.find((email) => email.id === id)!;
    expect({ safe, flagged }).toEqual({ safe: safeEmail(cleanEmail(email), false, null), flagged: false });
    expect(safe).toMatchObject({ subject: email.subject, withheld: "nothing" });
  }
});

test("old sessions go with all their rows", async () => {
  const t = backend();
  await t.mutation(api.sessions.open, { key: KEY });
  vi.setSystemTime(Date.now() + DAY_MS);
  await t.mutation(api.sessions.open, { key: OTHER_KEY });

  vi.setSystemTime(Date.now() + DAY_MS);
  await t.mutation(internal.sessions.removeOld, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await rows(t)).toMatchObject({ sessions: 2, entries: 10 }); // KEY's is two days old, not older

  vi.setSystemTime(Date.now() + 1);
  await t.mutation(internal.sessions.removeOld, {});
  await t.finishAllScheduledFunctions(vi.runAllTimers);
  expect(await rows(t)).toEqual({ sessions: 1, readings: 5, runs: 0, entries: 5 });
  expect(await t.query(api.record.list, { key: KEY })).toEqual([]);
  expect(await t.query(api.record.list, { key: OTHER_KEY })).toHaveLength(5);
});

test("a call whose arguments do not fit is refused with a code that quotes none of them", async () => {
  const t = backend();
  const text = "a private text";
  await t.mutation(api.scenes.play, { key: KEY, scene: 1 });
  // What a page may still ask that was left open while the site was updated.
  const calls = [
    t.mutation(api.sessions.deviceOnly, { key: KEY } as never),
    t.mutation(api.scenes.play, { key: KEY, scene: 3 as never }),
    t.mutation(api.runs.answer, { key: KEY, questionId: "x", answer: "maybe" as never }),
    t.mutation(api.runs.answer, { key: KEY, answer: "yes" } as never),
    t.action(api.tryIt.check, { key: KEY, text } as never),
    t.action(api.tryIt.check, { key: KEY, text: [text] as never, html: false }),
  ];
  for (const { status, reason } of (await Promise.allSettled(calls)) as PromiseRejectedResult[]) {
    expect({ status, code: reason.data }).toEqual({ status: "rejected", code: "bad_arguments" });
    expect(String(reason)).not.toMatch(new RegExp(`${KEY}|${text}`));
  }
  const key = [KEY] as never;
  await expect(t.mutation(api.sessions.open, { key })).rejects.toMatchObject({ data: "bad_key" });
  await expect(t.action(api.tryIt.check, { key, text, html: false })).rejects.toMatchObject({ data: "bad_key" });
  expect(await t.query(api.sessions.view, { key })).toBeNull();
  expect(await t.query(api.record.list, {} as never)).toEqual([]);
});

test("no function that a browser calls leaves its arguments to Convex, which would log a call that does not fit", () => {
  const modules = import.meta.glob<object>(["./*.ts", "!./*.*.ts"], { eager: true });
  const functions = Object.values(modules).flatMap((module) => Object.entries(module));
  const isOpen = functions.filter(([, value]) => value.isPublic);
  expect(isOpen.length).toBeGreaterThan(6);
  for (const [name, { exportArgs }] of isOpen) expect(JSON.parse(exportArgs()).value ?? {}, name).toEqual({});
});
