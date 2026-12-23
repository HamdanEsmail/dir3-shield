// How much the site may spend on Claude, and how often a visitor may ask for something.

import { DAY, HOUR, MINUTE, RateLimiter } from "@convex-dev/rate-limiter";
import type { JsonObject, ModelRequest } from "@dir3/gate/types";
import { ConvexError, v } from "convex/values";
import { components } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalMutation, type MutationCtx, type QueryCtx } from "./_generated/server";
import { asker, mayAskClaude } from "./running";

/**
 * How often, in fixed windows that begin with the minute, the hour and the day (UTC). The limits per visitor are kept
 * under the session's id, so the key goes no further than its session. Anyone can make up keys, and with them visitors.
 * So what costs something also has a limit for everyone together, and a short one, or a script would use up the day.
 */
export const limits = new RateLimiter(components.rateLimiter, {
  play: { kind: "fixed window", rate: 10, period: MINUTE, start: 0 },
  tryIt: { kind: "fixed window", rate: 5, period: MINUTE, start: 0 },
  tryItOwnHour: { kind: "fixed window", rate: 20, period: HOUR, start: 0 },
  link: { kind: "fixed window", rate: 60, period: MINUTE, start: 0 },
  linkDay: { kind: "fixed window", rate: 100, period: DAY, start: 0 },
  linksDay: { kind: "fixed window", rate: 20_000, period: DAY, start: 0, shards: 10 },
  playLiveHour: { kind: "fixed window", rate: 60, period: HOUR, start: 0 },
  tryItHour: { kind: "fixed window", rate: 120, period: HOUR, start: 0 },
  tryItDay: { kind: "fixed window", rate: 300, period: DAY, start: 0 },
  newSession: { kind: "fixed window", rate: Number(env.NEW_VISITORS_PER_MINUTE) || 30, period: MINUTE, start: 0 },
  newSessionDay: { kind: "fixed window", rate: 5_000, period: DAY, start: 0 },
  newLink: { kind: "fixed window", rate: 30, period: MINUTE, start: 0 },
  newLinkDay: { kind: "fixed window", rate: 2_000, period: DAY, start: 0 },
});

export type Limit =
  { name: (typeof PER_SESSION)[number]; key: Id<"sessions"> } | { name: (typeof FOR_EVERYONE)[number] };
export const PER_SESSION = ["play", "tryIt", "tryItOwnHour", "link", "linkDay"] as const;
const FOR_EVERYONE = [
  "linksDay", "playLiveHour", "tryItHour", "tryItDay", "newSession", "newSessionDay", "newLink", "newLinkDay",
] as const;

/** The milliseconds until none of these limits stands in the way; 0 when none does. Counts nothing. */
export async function waitFor(ctx: QueryCtx, all: readonly Limit[]): Promise<number> {
  const waits = await Promise.all(all.map(({ name, ...key }) => limits.check(ctx, name, key)));
  return Math.max(0, ...waits.map(({ ok, retryAfter }) => (ok ? 0 : retryAfter)));
}

/** Counts one use against each of these limits, or against none: then it gives the wait, else 0. */
export async function countOne(ctx: MutationCtx, all: readonly Limit[]): Promise<number> {
  const wait = await waitFor(ctx, all);
  if (wait === 0) for (const { name, ...key } of all) await limits.limit(ctx, name, key);
  return wait;
}

/**
 * For a mutation that an action needs. What all visitors share is counted in one row, and Convex gives a mutation up
 * when others keep changing its row. It has done nothing then, so a moment later it is made again.
 */
export async function retried<T>(mutate: () => Promise<T>): Promise<T> {
  for (let left = 4; ; left--) {
    try {
      return await mutate();
    } catch (error) {
      if (left === 0 || error instanceof ConvexError) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 + 400 * Math.random()));
    }
  }
}

type Purpose = ModelRequest["purpose"];

// US dollars for a million tokens. Haiku 5.5 has this price for prompts of up to 100,000 tokens; ours are far shorter.
const HAIKU = { input: 0.1, output: 0.5 };
const SONNET = { input: 2, output: 10 };
const PRICE_USD: Record<Purpose, { input: number; output: number }> = {
  assistant: HAIKU,
  meaning: SONNET,
  judge: SONNET,
};

/**
 * What a call can cost at most, in millionths of a US dollar. No text has more tokens than bytes, and no answer more
 * than `max_tokens`. With `fallbacks`, a second model of the same price may do all of it again after a refusal.
 */
export function ceilingMicroUsd({ purpose, body }: ModelRequest): number {
  const bytes = new TextEncoder().encode(JSON.stringify(body)).length;
  const price = PRICE_USD[purpose];
  const once = bytes * price.input + Number(body.max_tokens) * price.output;
  return Math.ceil("fallbacks" in body ? 2 * once : once);
}

/** What a call cost, in millionths of a US dollar; null when its usage is not given. */
export function costMicroUsd(purpose: Purpose, usage: JsonObject): number | null {
  // When a refusal was handed on to another Sonnet, `iterations` lists all attempts and the total only the last one.
  const { iterations } = usage;
  const attempts = Array.isArray(iterations) && iterations.length > 0 ? (iterations as JsonObject[]) : [usage];
  let cost = 0;
  for (const attempt of attempts) {
    const { input_tokens: input, output_tokens: output } = attempt;
    if (typeof input !== "number" || typeof output !== "number") return null;
    const written = Number(attempt.cache_creation_input_tokens ?? 0);
    const read = Number(attempt.cache_read_input_tokens ?? 0);
    const price = PRICE_USD[purpose];
    cost += (input + 1.25 * written + 0.1 * read) * price.input + output * price.output;
  }
  return Math.ceil(cost);
}

/**
 * Has to be asked directly before every call to Claude. Sets aside what the call can cost at most. Gives null, and then
 * there is no call, when today's budget has no room for it, the owner's switch is on or whoever asks is gone by now.
 */
export const reserve = internalMutation({
  args: { ...asker, microUsd: v.number() },
  handler: async (ctx, { microUsd, ...who }): Promise<Id<"spend"> | null> => {
    if (!(await mayAskClaude(ctx, who))) return null;
    const spent = await spentToday(ctx);
    const total = (spent?.microUsd ?? 0) + microUsd;
    if (total > budgetMicroUsd()) return null;
    if (!spent) return ctx.db.insert("spend", { day: today(), microUsd: total });
    await ctx.db.patch("spend", spent._id, { microUsd: total });
    return spent._id;
  },
});

/** Puts what a call really cost in the place of its reservation. */
export const settle = internalMutation({
  args: { spendId: v.id("spend"), reserved: v.number(), microUsd: v.number() },
  handler: async (ctx, { spendId, reserved, microUsd }): Promise<null> => {
    const spent = await ctx.db.get("spend", spendId);
    if (spent) await ctx.db.patch("spend", spendId, { microUsd: spent.microUsd - reserved + microUsd });
    return null;
  },
});

/** Whether so much could still be set aside today. */
export async function hasRoomFor(ctx: QueryCtx, usd: number): Promise<boolean> {
  const spent = await spentToday(ctx);
  return (spent?.microUsd ?? 0) + toMicroUsd(usd) <= budgetMicroUsd();
}

/** A budget that is no number is none. */
function budgetMicroUsd(): number {
  const usd = Number(env.LIVE_BUDGET_USD_PER_DAY ?? "0.50");
  return Number.isFinite(usd) ? toMicroUsd(usd) : 0;
}

const toMicroUsd = (usd: number) => Math.round(usd * 1_000_000);

const spentToday = (ctx: QueryCtx) =>
  ctx.db
    .query("spend")
    .withIndex("by_day", (q) => q.eq("day", today()))
    .unique();

/** The day in UTC, as "2026-12-22". */
const today = () => new Date().toISOString().slice(0, 10);
