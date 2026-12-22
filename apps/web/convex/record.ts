// The record of a session. Every entry is sealed over the one before it; none is ever changed.

import { appendEntry } from "@dir3/gate/record";
import type { GateEvent, RecordEntry } from "@dir3/gate/types";
import type { Doc, Id } from "./_generated/dataModel";
import { type MutationCtx, query, type QueryCtx } from "./_generated/server";
import { findSession } from "./visitor";

/** The whole record, entry 1 on top, as `verifyChain` wants it. */
export const list = query({
  handler: async (ctx, { key }: { key: string }): Promise<RecordEntry[]> => {
    const session = await findSession(ctx, key);
    if (!session) return [];
    const entries = await ctx.db
      .query("entries")
      .withIndex("by_sessionId_and_n", (q) => q.eq("sessionId", session._id))
      .collect();
    return entries.map(toEntry);
  },
});

/** The entries of one run, in their order. */
export async function stepsOfRun(ctx: QueryCtx, runId: string): Promise<RecordEntry[]> {
  const entries = await ctx.db
    .query("entries")
    .withIndex("by_runId_and_n", (q) => q.eq("runId", runId))
    .collect();
  return entries.map(toEntry);
}

/** The last entries of a record, in their order. */
export async function newestEntries(ctx: QueryCtx, sessionId: Id<"sessions">, count: number): Promise<RecordEntry[]> {
  const entries = await ctx.db
    .query("entries")
    .withIndex("by_sessionId_and_n", (q) => q.eq("sessionId", sessionId))
    .order("desc")
    .take(count);
  return entries.reverse().map(toEntry);
}

/**
 * Seals events into the record and gives the ids of the entries. A mutation is one transaction, so no two entries can
 * follow the same one.
 */
export async function addEntries(
  ctx: MutationCtx,
  sessionId: Id<"sessions">,
  runId: string | null,
  events: readonly GateEvent[],
): Promise<Id<"entries">[]> {
  const ids: Id<"entries">[] = [];
  let last = (await newestEntries(ctx, sessionId, 1))[0] ?? null;
  const at = new Date().toISOString();
  for (const event of events) {
    last = appendEntry(last, event, at);
    ids.push(await ctx.db.insert("entries", { ...last, data: JSON.stringify(last.data), sessionId, runId }));
  }
  return ids;
}

function toEntry({ n, at, kind, data, prev, hash }: Doc<"entries">): RecordEntry {
  return { n, at, kind, data: JSON.parse(data), prev, hash };
}
