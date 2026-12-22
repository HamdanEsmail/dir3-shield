// The visitor's key: 32 hex characters that the browser makes. Nothing else opens a session, so the key is never
// logged, sealed into an entry or sent back.
//
// That is also why no function that a browser calls declares `args`. Convex would check them, but a call that is not as
// declared goes into its log as a whole, with the key and a pasted text, and a page that was left open during an update
// makes such calls. These functions look at what they get themselves and refuse it with a code.

import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";

export const isKey = (key: unknown): boolean => typeof key === "string" && /^[0-9a-f]{32}$/.test(key);

export async function findSession(ctx: QueryCtx, key: string): Promise<Doc<"sessions"> | null> {
  if (!isKey(key)) return null;
  return ctx.db
    .query("sessions")
    .withIndex("by_key", (q) => q.eq("key", key))
    .unique();
}
