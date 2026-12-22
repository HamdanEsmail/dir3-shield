// Starting a scene.

import { MAX_TURNS } from "@dir3/assistant/run";
import type { Source } from "@dir3/gate/types";
import { ConvexError } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import { env, mutation, type QueryCtx } from "./_generated/server";
import { COST_CEILING_USD, hasRoomFor, limits } from "./budget";
import { begin } from "./runs";
import { openSession } from "./sessions";

type PlayResult = { ok: true } | { ok: false; retryAfterMs: number };

export const play = mutation({
  handler: async (ctx, { key, scene }: { key: string; scene: 1 }): Promise<PlayResult> => {
    if (scene !== 1) throw new ConvexError("bad_arguments");
    const session = await openSession(ctx, key);
    const { ok, retryAfter } = await limits.limit(ctx, "play", { key: session._id });
    if (!ok) return { ok, retryAfterMs: retryAfter };
    await begin(ctx, session, await modeFor(ctx, session), null);
    return { ok: true };
  },
});

/** The most that a whole run can set aside: a second opinion, a translation and every turn of the assistant. */
const RUN_CEILING_USD = COST_CEILING_USD.judge + COST_CEILING_USD.meaning + MAX_TURNS * COST_CEILING_USD.assistant;

/** Whether Claude is asked in this run or the recordings answer. It is decided once, here. */
async function modeFor(ctx: QueryCtx, { onDeviceOnly }: Doc<"sessions">): Promise<Source> {
  if (!env.ANTHROPIC_API_KEY || env.LIVE_ASSISTANT === "off" || onDeviceOnly) return "recorded";
  return (await hasRoomFor(ctx, RUN_CEILING_USD)) ? "live" : "recorded";
}
