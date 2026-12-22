// Who may still go on. A step or a check can take a minute, and in the meantime the owner's switch may have been turned
// on, the session deleted or the scene begun anew. So this is asked again at every point where it counts.

import { type ObjectType, v } from "convex/values";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { runOf, type StoredState } from "./view";

export const runRef = { sessionId: v.id("sessions"), revision: v.number() };
export type RunRef = ObjectType<typeof runRef>;

/** The run, if it still goes on. A newer one may have taken its place, or the owner's switch may have ended it. */
export async function findRun(ctx: QueryCtx, { sessionId, revision }: RunRef): Promise<Doc<"runs"> | null> {
  const run = await runOf(ctx, sessionId);
  if (run?.revision !== revision) return null;
  const { status }: StoredState = JSON.parse(run.state);
  return status === "running" ? run : null;
}

/** On whose behalf Claude is asked: a run, or a check of "Try it", which has no revision. */
export const asker = { sessionId: v.id("sessions"), revision: v.optional(v.number()) };
export type Asker = ObjectType<typeof asker>;

export async function mayAskClaude(ctx: QueryCtx, { sessionId, revision }: Asker): Promise<boolean> {
  const session = await ctx.db.get("sessions", sessionId);
  if (!session || session.onDeviceOnly) return false;
  return revision === undefined || (await findRun(ctx, { sessionId, revision })) !== null;
}
