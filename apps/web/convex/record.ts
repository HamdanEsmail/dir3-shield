// The record of a session. Every entry is sealed over the one before it; none is ever changed.

import { appendEntry } from "@dir3/gate/record";
import type { GateEvent, RecordEntry } from "@dir3/gate/types";
import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { type MutationCtx, query } from "./_generated/server";
import { findSession } from "./visitor";

/** The whole record, entry 1 on top, as `verifyChain` wants it. */
export const list = query({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<RecordEntry[]> => {
    const session = await findSession(ctx, key);
    if (!session) return [];
    const entries = await ctx.db
      .query("entries")
      .withIndex("by_sessionId_and_n", (q) => q.eq("sessionId", session._id))
      .collect();
    return entries.map(toEntry);
  },
});

/** Seals events into the record. A mutation is one transaction, so no two entries can follow the same one. */
export async function addEntries(
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  runId: string | null,
  events: readonly GateEvent[],
): Promise<void> {
  const newest = await ctx.db
    .query("entries")
    .withIndex("by_sessionId_and_n", (q) => q.eq("sessionId", sessionId))
    .order("desc")
    .first();
  let last = newest && toEntry(newest);
  const at = new Date().toISOString();
  for (const event of events) {
    last = appendEntry(last, event, at);
    await ctx.db.insert("entries", { ...last, data: JSON.stringify(last.data), sessionId, runId });
  }
}

export function toEntry({ n, at, kind, data, prev, hash }: Doc<"entries">): RecordEntry {
  return { n, at, kind, data: JSON.parse(data), prev, hash };
}
