import { ConvexError } from "convex/values";
import { expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import { costMicroUsd, retried } from "./budget";
import { backend } from "./test.setup";

const spent = (t: ReturnType<typeof backend>) => t.run((ctx) => ctx.db.query("spend").collect());

test("two reservations never pass the day's budget", async () => {
  vi.stubEnv("LIVE_BUDGET_USD_PER_DAY", "0.05");
  const t = backend();
  const both = await Promise.all([
    t.mutation(internal.budget.reserve, { purpose: "judge" }),
    t.mutation(internal.budget.reserve, { purpose: "judge" }),
  ]);
  expect(both.filter((reservation) => reservation !== null)).toHaveLength(1);
  expect(await spent(t)).toMatchObject([{ day: "2026-12-22", microUsd: 30_000 }]);

  expect(await t.mutation(internal.budget.reserve, { purpose: "assistant" })).not.toBeNull();
});

test("half a dollar a day unless told otherwise, and nothing when the number makes no sense", async () => {
  const t = backend();
  for (let i = 0; i < 16; i++) expect(await t.mutation(internal.budget.reserve, { purpose: "judge" })).not.toBeNull();
  expect(await t.mutation(internal.budget.reserve, { purpose: "judge" })).toBeNull(); // 17 * 0.03 = 0.51

  vi.setSystemTime(Date.parse("2026-12-23T00:00:00Z"));
  for (const wrong of ["", "half", "-1", "Infinity"]) {
    vi.stubEnv("LIVE_BUDGET_USD_PER_DAY", wrong);
    expect(await t.mutation(internal.budget.reserve, { purpose: "meaning" }), wrong).toBeNull();
  }
});

test("what a call really cost takes the place of its reservation, on the day it was made", async () => {
  const t = backend();
  vi.setSystemTime(Date.parse("2026-12-22T23:59:59Z"));
  const reservation = await t.mutation(internal.budget.reserve, { purpose: "judge" });
  vi.setSystemTime(Date.parse("2026-12-23T00:00:05Z"));
  await t.mutation(internal.budget.settle, { ...reservation!, microUsd: 1_800 });
  expect(await spent(t)).toMatchObject([{ day: "2026-12-22", microUsd: 1_800 }]);
});

test("the cost of a call from the usage that Claude reports", () => {
  const usage = { input_tokens: 700, output_tokens: 40, cache_creation_input_tokens: null, cache_read_input_tokens: 0 };
  expect(costMicroUsd("judge", usage)).toBe(1_800);
  expect(costMicroUsd("assistant", usage)).toBe(90);
  expect(costMicroUsd("meaning", { ...usage, output_tokens: 41 })).toBe(91); // 90.5, rounded up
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
