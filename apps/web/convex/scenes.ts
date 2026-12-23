// Starting a scene.

import type { Source } from "@dir3/gate/types";
import { ConvexError } from "convex/values";
import type { SceneNumber } from "../src/view/types";
import type { Doc } from "./_generated/dataModel";
import { env, mutation, type MutationCtx } from "./_generated/server";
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
 * So much of the day's budget the scenes leave alone. They have recordings, and a visitor's own text has none: when
 * Claude cannot be asked about it, it is stopped, however harmless it is. This is enough for about a hundred of them.
 */
const LEFT_FOR_CHECKS_USD = 0.3;

/** Whether Claude is asked in this run or the recordings answer. It is decided once, here. */
async function modeFor(ctx: MutationCtx, { onDeviceOnly }: Doc<"sessions">): Promise<Source> {
  if (!env.ANTHROPIC_API_KEY || env.LIVE_ASSISTANT === "off" || onDeviceOnly) return "recorded";
  if (!(await hasRoomFor(ctx, LEFT_FOR_CHECKS_USD))) return "recorded";
  return (await countOne(ctx, [{ name: "playLiveHour" }])) === 0 ? "live" : "recorded";
}
