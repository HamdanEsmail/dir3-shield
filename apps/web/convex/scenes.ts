// Starting a scene.

import type { Source } from "@dir3/gate/types";
import { ConvexError } from "convex/values";
import type { SceneNumber } from "../src/view/types";
import type { Doc } from "./_generated/dataModel";
import { env, mutation, type QueryCtx } from "./_generated/server";
import { countOne, hasRoomFor } from "./budget";
import { begin } from "./runs";
import { openSession } from "./sessions";

type PlayResult = { ok: true } | { ok: false; retryAfterMs: number };

export const play = mutation({
  handler: async (ctx, { key, scene }: { key: string; scene: SceneNumber }): Promise<PlayResult> => {
    if (scene !== 1 && scene !== 2) throw new ConvexError("bad_arguments");
    const { session, retryAfterMs } = await openSession(ctx, key);
    if (!session) return { ok: false, retryAfterMs };
    const wait = await countOne(ctx, [{ name: "play", key: session._id }]);
    if (wait > 0) return { ok: false, retryAfterMs: wait };
    await begin(ctx, session, scene, await modeFor(ctx, session), null);
    return { ok: true };
  },
});

/**
 * What has to be left of the day's budget for a live run. Its calls come one after the other, and each is settled
 * before the next. So this is what the largest one sets aside, a second opinion on the scene's email, and a little for
 * the rest.
 */
const RUN_NEEDS_USD = 0.1;

/** Whether Claude is asked in this run or the recordings answer. It is decided once, here. */
async function modeFor(ctx: QueryCtx, { onDeviceOnly }: Doc<"sessions">): Promise<Source> {
  if (!env.ANTHROPIC_API_KEY || env.LIVE_ASSISTANT === "off" || onDeviceOnly) return "recorded";
  return (await hasRoomFor(ctx, RUN_NEEDS_USD)) ? "live" : "recorded";
}
