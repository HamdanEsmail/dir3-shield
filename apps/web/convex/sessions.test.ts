/// <reference types="vite/client" />
import { verifyChain } from "@dir3/gate/record";
import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { backend, KEY, OTHER_KEY } from "./test.setup";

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
    t.mutation(api.scenes.play, { key: KEY, scene: 2 as never }),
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
