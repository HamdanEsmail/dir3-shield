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
