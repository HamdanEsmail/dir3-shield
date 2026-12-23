// A visitor's session: opened once per key, deleted after two days.

import { createGate } from "@dir3/gate/gate";
import { recordedAnswers, recordedGuard } from "@dir3/gate/model";
import type { GateEvent } from "@dir3/gate/types";
import { answers, cutoffs, inbox, scores } from "@dir3/scenes";
import { ConvexError, v } from "convex/values";
import type { ControlRoomView } from "../src/view/types";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx, query } from "./_generated/server";
import { countOne, limits, PER_SESSION } from "./budget";
import { addEntries } from "./record";
import { endLiveRun } from "./runs";
import { controlRoom, readingRow } from "./view";
import { findSession, isKey } from "./visitor";

export const open = mutation({
  handler: async (ctx, { key }: { key: string }): Promise<null> => {
    await sessionFor(ctx, key);
    return null;
  },
});

export const view = query({
  handler: async (ctx, { key }: { key: string }): Promise<ControlRoomView | null> => {
    const session = await findSession(ctx, key);
    return session && controlRoom(ctx, session);
  },
});

/** The switch "Check mail on this device only". While it is on, Claude is asked for nothing. */
export const deviceOnly = mutation({
  handler: async (ctx, { key, on }: { key: string; on: boolean }): Promise<null> => {
    if (typeof on !== "boolean") throw new ConvexError("bad_arguments");
    const { _id: sessionId } = await sessionFor(ctx, key);
    await ctx.db.patch("sessions", sessionId, { onDeviceOnly: on });
    if (on) await endLiveRun(ctx, sessionId);
    return null;
  },
});

/** What stands for `letter` and `safe` in the reading of a waiting email. */
const NOT_STORED = "null";

/**
 * The session of a key. A new key gets one in which the gate has read the emails that wait in the inbox. It throws when
 * there were too many new ones just now: the page then says so, and tries again by itself as soon as there is room.
 */
export async function sessionFor(ctx: MutationCtx, key: string): Promise<Doc<"sessions">> {
  if (!isKey(key)) throw new ConvexError("bad_key");
  const known = await findSession(ctx, key);
  if (known) return known;
  const retryAfterMs = await countOne(ctx, [{ name: "newSession" }, { name: "newSessionDay" }]);
  if (retryAfterMs > 0) throw new ConvexError({ code: "too_many", retryAfterMs });

  const sessionId = await ctx.db.insert("sessions", { key, onDeviceOnly: false, revision: 0, createdAt: Date.now() });
  // What the guard and Claude say about these emails is stored, so nothing has to be asked here.
  const [guard, ask] = [recordedGuard(scores), recordedAnswers(answers)];
  const gate = createGate({ guard, ask, cutoffs, onDeviceOnly: false });
  const inOrder = inbox.toSorted((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  const events: GateEvent[] = [];
  for (const email of inOrder) {
    const reading = await gate.read(email);
    // The page shows only what became of these emails, and the assistant's copy is made again when it is needed.
    const row = { ...readingRow(email, reading), letter: NOT_STORED, safe: NOT_STORED };
    await ctx.db.insert("readings", { sessionId, revision: 0, ...row });
    events.push(reading.event);
  }
  await addEntries(ctx, sessionId, null, events);
  return (await ctx.db.get("sessions", sessionId))!;
}

const MAX_AGE_MS = 2 * 24 * 60 * 60 * 1000;
/** So many rows at a time stay far below what one transaction may touch. */
const BATCH = 200;

/** Deletes the sessions that are older than two days. From then on their keys open new ones; the rows follow. */
export const removeOld = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const old = await ctx.db
      .query("sessions")
      .withIndex("by_createdAt", (q) => q.lt("createdAt", Date.now() - MAX_AGE_MS))
      .take(BATCH);
    for (const { _id: sessionId } of old) {
      await ctx.db.delete("sessions", sessionId);
      await ctx.scheduler.runAfter(0, internal.sessions.removeRows, { sessionId });
    }
    if (old.length === BATCH) await ctx.scheduler.runAfter(0, internal.sessions.removeOld, {});
    return null;
  },
});

export const removeRows = internalMutation({
  args: { sessionId: v.id("sessions") },
  handler: async (ctx, { sessionId }): Promise<null> => {
    for (const table of ["readings", "runs", "links"] as const) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
        .collect();
      for (const { _id } of rows) await ctx.db.delete(table, _id);
    }
    const reports = await ctx.db
      .query("reports")
      .withIndex("by_sessionId_and_entryId", (q) => q.eq("sessionId", sessionId))
      .collect();
    for (const { _id } of reports) await ctx.db.delete("reports", _id);
    for (const name of PER_SESSION) await limits.reset(ctx, name, { key: sessionId });

    const entries = await ctx.db
      .query("entries")
      .withIndex("by_sessionId_and_n", (q) => q.eq("sessionId", sessionId))
      .take(BATCH);
    for (const { _id } of entries) await ctx.db.delete("entries", _id);
    if (entries.length === BATCH) await ctx.scheduler.runAfter(0, internal.sessions.removeRows, { sessionId });
    return null;
  },
});
