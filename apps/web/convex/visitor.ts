// The visitor's key: 32 hex characters that the browser makes. Nothing else opens a session, so the key is never
// logged, sealed into an entry or sent back.

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

export const isKey = (key: string): boolean => /^[0-9a-f]{32}$/.test(key);

export async function findSession(ctx: QueryCtx, key: string): Promise<Doc<"sessions"> | null> {
  if (!isKey(key)) return null;
  return ctx.db
    .query("sessions")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}
