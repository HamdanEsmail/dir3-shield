// "Try it": a visitor's own text through the gate. The text is neither stored nor logged; the record gets its hash.

import { cleanEmail } from "@dir3/gate/clean";
import { createGate } from "@dir3/gate/gate";
import { isBlank } from "@dir3/gate/text";
import type { GateEvent, RawEmail } from "@dir3/gate/types";
import { cutoffs } from "@dir3/scenes";
import { ConvexError, v } from "convex/values";
import type { LetterView } from "../src/view/types";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, env, internalMutation, mutation, type MutationCtx, query } from "./_generated/server";
import { countOne, type Limit, retried, waitFor } from "./budget";
import { guardPort } from "./guard";
import { modelPort } from "./model";
import { addEntries } from "./record";
import { NEW_SESSION, openSession } from "./sessions";
import { letterView } from "./view";
import { findSession, isKey } from "./visitor";

export type TryItResult =
  | { ok: true; letter: LetterView; ms: number; checkId: string }
  | { ok: false; reason: "too_long" | "empty" | "too_many"; retryAfterMs: number | null };

/** `onDeviceOnly`: the switch as the page shows it, which may not have arrived here yet. The stricter one counts. */
type Paste = { key: string; text: string; html: boolean; onDeviceOnly?: boolean };

/** What may be pasted, in UTF-16 units, as the browser counts them. */
const MAX_LENGTH = { text: 5_000, html: 20_000 };
/** What the guard service takes. A single sign can stand for a whole phrase, so a short text can become too long. */
const MAX_GUARD_TEXT = 20_000;

export const check = action({
  handler: async (ctx, { key, text, html, onDeviceOnly: isSwitchOn = false }: Paste): Promise<TryItResult> => {
    if (!isKey(key)) throw new ConvexError("bad_key");
    const isPaste = typeof text === "string" && typeof html === "boolean" && typeof isSwitchOn === "boolean";
    if (!isPaste) throw new ConvexError("bad_arguments");
    const tooLong = { ok: false, reason: "too_long", retryAfterMs: null } as const;
    if (text.length > (html ? MAX_LENGTH.html : MAX_LENGTH.text)) return tooLong;
    const email: RawEmail = {
      id: "try-it",
      from: { name: "", address: "" },
      receivedAt: "",
      subject: "",
      text: html ? null : text,
      html: html ? text : null,
      attachments: 0,
    };
    const { guardText } = cleanEmail(email);
    if (guardText.length > MAX_GUARD_TEXT) return tooLong;
    if (isBlank(guardText)) return { ok: false, reason: "empty", retryAfterMs: null };
    const admission = await retried(() => ctx.runMutation(internal.tryIt.admit, { key }));
    if (!admission.ok) return { ok: false, reason: "too_many", retryAfterMs: admission.retryAfterMs };

    const { sessionId } = admission;
    const onDeviceOnly = isSwitchOn || admission.onDeviceOnly;
    const startedAt = Date.now();
    const ask = modelPort(ctx, "live", { sessionId });
    const gate = createGate({ guard: guardPort(env), ask, cutoffs, onDeviceOnly });
    const reading = await gate.read(email);
    const ms = Date.now() - startedAt;
    const { email: _, ...data } = reading.event.data;
    const sealed = JSON.stringify({ ...data, flagged: reading.check.flagged });
    const checkId = await retried(() => ctx.runMutation(internal.tryIt.seal, { sessionId, data: sealed }));
    return { ok: true, letter: letterView(email, reading), ms, checkId };
  },
});

type Admission = { ok: true; sessionId: Id<"sessions">; onDeviceOnly: boolean } | { ok: false; retryAfterMs: number };

const EVERYONES_CHECKS: readonly Limit[] = [{ name: "tryItHour" }, { name: "tryItDay" }];
const visitorsChecks = (key: Id<"sessions">): readonly Limit[] => [
  { name: "tryIt", key },
  { name: "tryItOwnHour", key },
];

/** Counts a check against the visitor's limits and everyone's. A refused one counts for none and opens no session. */
export const admit = internalMutation({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<Admission> => {
    const known = await findSession(ctx, key);
    const visitors = known ? visitorsChecks(known._id) : NEW_SESSION;
    const wait = await waitFor(ctx, [...EVERYONES_CHECKS, ...visitors]);
    if (wait > 0) return { ok: false, retryAfterMs: wait };

    const { session, retryAfterMs } = await openSession(ctx, key);
    if (!session) return { ok: false, retryAfterMs };
    const { _id: sessionId, onDeviceOnly } = session;
    await countOne(ctx, [...EVERYONES_CHECKS, ...visitorsChecks(sessionId)]);
    return { ok: true, sessionId, onDeviceOnly };
  },
});

/** Seals a check and gives its id. The session may have been deleted in the meantime: then it is only counted. */
export const seal = internalMutation({
  args: { sessionId: v.id("sessions"), data: v.string() },
  handler: async (ctx, { sessionId, data }): Promise<Id<"entries"> | ""> => {
    const event: GateEvent = { kind: "text_checked", data: JSON.parse(data) };
    await planCount(ctx, event.data.flagged ? ["checked", "stopped"] : ["checked"]);
    if (!(await ctx.db.get("sessions", sessionId))) return "";
    const [checkId] = await addEntries(ctx, sessionId, null, [event]);
    return checkId;
  },
});

type Report = { key: string; checkId: string; kind: "missed" | "false_alarm" };

/** The visitor says that a check was wrong. It counts once for each of their own, and only as what it can be. */
export const report = mutation({
  handler: async (ctx, { key, checkId, kind }: Report): Promise<{ counted: boolean }> => {
    const session = await findSession(ctx, key);
    const entryId = typeof checkId === "string" ? ctx.db.normalizeId("entries", checkId) : null;
    const entry = entryId && (await ctx.db.get("entries", entryId));
    if (!session || entry?.sessionId !== session._id || entry.kind !== "text_checked") return { counted: false };
    const isStopped: boolean = JSON.parse(entry.data).flagged;
    if (kind !== (isStopped ? "false_alarm" : "missed")) return { counted: false };

    const mine = { sessionId: session._id, entryId: entry._id };
    const known = await ctx.db
      .query("reports")
      .withIndex("by_sessionId_and_entryId", (q) => q.eq("sessionId", mine.sessionId).eq("entryId", mine.entryId))
      .unique();
    if (known) return { counted: false };
    await ctx.db.insert("reports", mine);
    await planCount(ctx, [isStopped ? "falseAlarms" : "missed"]);
    return { counted: true };
  },
});

const NONE = { checked: 0, stopped: 0, missed: 0, falseAlarms: 0 };
type Tally = typeof NONE;

/** The checks of all visitors since the start. */
export const tally = query({
  handler: async (ctx): Promise<Tally> => {
    const { checked, stopped, missed, falseAlarms } = (await ctx.db.query("tally").first()) ?? NONE;
    return { checked, stopped, missed, falseAlarms };
  },
});

/**
 * Everyone's checks change the same row, so it is changed a moment later, by a mutation that Convex repeats until it goes
 * through. No check waits for it or fails with it.
 */
const planCount = (ctx: MutationCtx, fields: (keyof Tally)[]) =>
  ctx.scheduler.runAfter(0, internal.tryIt.count, { fields });

const field = v.union(v.literal("checked"), v.literal("stopped"), v.literal("missed"), v.literal("falseAlarms"));

export const count = internalMutation({
  args: { fields: v.array(field) },
  handler: async (ctx, { fields }): Promise<null> => {
    const id = (await ctx.db.query("tally").first())?._id ?? (await ctx.db.insert("tally", NONE));
    const row = (await ctx.db.get("tally", id))!;
    for (const name of fields) row[name] += 1;
    await ctx.db.replace("tally", id, row);
    return null;
  },
});
