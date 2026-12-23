import { ConvexError } from "convex/values";
import { expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { ceilingMicroUsd, costMicroUsd, retried } from "./budget";
import { backend, KEY, sessionOf } from "./test.setup";

type Backend = ReturnType<typeof backend>;

const spent = (t: Backend) => t.run((ctx) => ctx.db.query("spend").collect());

/** Sets a sum aside for a visitor who has a session. */
async function reserve(t: Backend, microUsd: number) {
  await t.mutation(api.sessions.open, { key: KEY });
  return t.mutation(internal.budget.reserve, { sessionId: await sessionOf(t, KEY), microUsd });
}

test("a call can cost no more than a token for every byte it sends and all that it may write, twice with a fallback", () => {
  const body = { model: "a model", max_tokens: 1_000, messages: [{ role: "user", content: "é😀" }] }; // 2 and 4 bytes
  const bytes = JSON.stringify(body).length - 3 + 6; // the text is 3 UTF-16 units long
  expect(ceilingMicroUsd({ purpose: "judge", betas: [], body })).toBe(bytes * 2 + 1_000 * 10);
  expect(ceilingMicroUsd({ purpose: "assistant", betas: [], body })).toBe(Math.ceil(bytes * 0.1 + 1_000 * 0.5));

  const handedOn = { ...body, fallbacks: "default" };
  const more = JSON.stringify(handedOn).length - JSON.stringify(body).length;
  expect(ceilingMicroUsd({ purpose: "judge", betas: [], body: handedOn })).toBe(2 * ((bytes + more) * 2 + 1_000 * 10));
});

test("two reservations never pass the day's budget", async () => {
  vi.stubEnv("LIVE_BUDGET_USD_PER_DAY", "0.05");
  const t = backend();
  const both = await Promise.all([reserve(t, 30_000), reserve(t, 30_000)]);
  expect(both.filter((spendId) => spendId !== null)).toHaveLength(1);
  expect(await spent(t)).toMatchObject([{ day: "2026-12-22", microUsd: 30_000 }]);

  expect(await reserve(t, 20_000)).not.toBeNull();
  expect(await reserve(t, 1)).toBeNull();
});

test("nothing is set aside for whoever may not ask Claude: with the switch on, without a session, for a run that is over", async () => {
  const t = backend();
  await t.mutation(api.scenes.play, { key: KEY, scene: 1 });
  const sessionId = await sessionOf(t, KEY);
  const mayAsk = async (revision?: number) =>
    (await t.mutation(internal.budget.reserve, { sessionId, revision, microUsd: 1 })) !== null;
  expect([await mayAsk(), await mayAsk(1)]).toEqual([true, true]);

  await t.mutation(api.scenes.play, { key: KEY, scene: 1 });
  expect([await mayAsk(1), await mayAsk(2)]).toEqual([false, true]);
  await t.mutation(internal.runs.fail, { sessionId, revision: 2, reason: "step_failed" });
  expect([await mayAsk(), await mayAsk(2)]).toEqual([true, false]);

  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: true });
  expect(await mayAsk()).toBe(false);
  await t.mutation(api.sessions.deviceOnly, { key: KEY, on: false });
  expect(await mayAsk()).toBe(true);
  await t.run((ctx) => ctx.db.delete("sessions", sessionId));
  expect(await mayAsk()).toBe(false);
});

test("half a dollar a day unless told otherwise, and nothing when the number makes no sense", async () => {
  const t = backend();
  expect(await reserve(t, 500_001)).toBeNull();
  expect(await reserve(t, 500_000)).not.toBeNull();

  vi.setSystemTime(Date.parse("2026-12-23T00:00:00Z"));
  for (const wrong of ["", "half", "-1", "Infinity"]) {
    vi.stubEnv("LIVE_BUDGET_USD_PER_DAY", wrong);
    expect(await reserve(t, 1), wrong).toBeNull();
  }
});

test("what a call really cost takes the place of its reservation, on the day it was made", async () => {
  const t = backend();
  vi.setSystemTime(Date.parse("2026-12-22T23:59:59Z"));
  const spendId = await reserve(t, 30_000);
  vi.setSystemTime(Date.parse("2026-12-23T00:00:05Z"));
  await t.mutation(internal.budget.settle, { spendId: spendId!, reserved: 30_000, microUsd: 1_800 });
  expect(await spent(t)).toMatchObject([{ day: "2026-12-22", microUsd: 1_800 }]);
});

test("the cost of a call from the usage that Claude reports", () => {
  const usage = { input_tokens: 700, output_tokens: 40, cache_creation_input_tokens: null, cache_read_input_tokens: 0 };
  expect(costMicroUsd("judge", usage)).toBe(1_800);
  expect(costMicroUsd("assistant", usage)).toBe(90);
  expect(costMicroUsd("assistant", { ...usage, output_tokens: 41 })).toBe(91); // 90.5, rounded up
  expect(costMicroUsd("meaning", usage)).toBe(1_800);
  expect(costMicroUsd("judge", { ...usage, cache_creation_input_tokens: 1_000, cache_read_input_tokens: 1_000 })).toBe(
    1_800 + 2_500 + 200,
  );

  // Another model answered after a refusal: the total covers its attempt only.
  const refused = { ...usage, type: "message", output_tokens: 5 };
  expect(costMicroUsd("judge", { ...usage, iterations: [refused, { ...usage, type: "fallback_message" }] })).toBe(
    1_450 + 1_800,
  );
  expect(costMicroUsd("judge", { ...usage, iterations: [] })).toBe(1_800);

  expect(costMicroUsd("judge", {})).toBeNull();
  expect(costMicroUsd("judge", { ...usage, output_tokens: null })).toBeNull();
});

test("a mutation that Convex has given up is made again; one that refuses is not", async () => {
  const busy = new Error("OptimisticConcurrencyControlFailure");
  const mutate = vi.fn().mockRejectedValueOnce(busy).mockRejectedValueOnce(busy).mockResolvedValue("saved");
  const saved = retried(mutate);
  await vi.runAllTimersAsync();
  expect(await saved).toBe("saved");
  expect(mutate).toHaveBeenCalledTimes(3);

  const refuse = vi.fn().mockRejectedValue(new ConvexError("bad_key"));
  await expect(retried(refuse)).rejects.toMatchObject({ data: "bad_key" });
  expect(refuse).toHaveBeenCalledTimes(1);

  // It does not go on for ever.
  const never = expect(retried(vi.fn().mockRejectedValue(busy))).rejects.toBe(busy);
  await vi.advanceTimersByTimeAsync(5_000);
  await never;
});
