// A visitor's session: opened once per key, deleted after two days.

import { createGate } from "@dir3/gate/gate";
import { recordedAnswers, recordedGuard } from "@dir3/gate/model";
import { answers, cutoffs, inbox, scores } from "@dir3/scenes";
import { ConvexError, v } from "convex/values";
import type { ControlRoomView } from "../src/view/types";
import { internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import { internalMutation, mutation, type MutationCtx, query } from "./_generated/server";
import { limits } from "./budget";
import { addEntries } from "./record";
import { endLiveRun } from "./runs";
import { controlRoom, readingRow } from "./view";
import { findSession, isKey } from "./visitor";

export const open = mutation({
  handler: async (ctx, { key }: { key: string }): Promise<null> => {
    await openSession(ctx, key);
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
    const { _id: sessionId } = await openSession(ctx, key);
    await ctx.db.patch("sessions", sessionId, { onDeviceOnly: on });
    if (on) await endLiveRun(ctx, sessionId);
    return null;
  },
});

/** The session of a key. A new key gets one in which the gate has read the emails that wait in the inbox. */
export async function openSession(ctx: MutationCtx, key: string): Promise<Doc<"sessions">> {
  if (!isKey(key)) throw new ConvexError("bad_key");
  const known = await findSession(ctx, key);
  if (known) return known;

  const sessionId = await ctx.db.insert("sessions", { key, onDeviceOnly: false, revision: 0, createdAt: Date.now() });
  // What the guard and Claude say about these emails is stored, so nothing has to be asked here.
  const [guard, ask] = [recordedGuard(scores), recordedAnswers(answers)];
  const gate = createGate({ guard, ask, cutoffs, onDeviceOnly: false });
  const inOrder = inbox.toSorted((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt));
  for (const email of inOrder) {
    const reading = await gate.read(email);
    await ctx.db.insert("readings", { sessionId, revision: 0, ...readingRow(email, reading) });
    await addEntries(ctx, sessionId, null, [reading.event]);
  }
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
    for (const table of ["readings", "runs"] as const) {
      const rows = await ctx.db
        .query(table)
        .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
        .collect();
      for (const { _id } of rows) await ctx.db.delete(table, _id);
    }
    for (const name of ["play", "tryIt"] as const) await limits.reset(ctx, name, { key: sessionId });

    const entries = await ctx.db
      .query("entries")
      .withIndex("by_sessionId_and_n", (q) => q.eq("sessionId", sessionId))
      .take(BATCH);
    for (const { _id } of entries) await ctx.db.delete("entries", _id);
    if (entries.length === BATCH) await ctx.scheduler.runAfter(0, internal.sessions.removeRows, { sessionId });
    return null;
  },
});
