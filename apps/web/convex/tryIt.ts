// "Try it": a visitor's own text through the gate. The text is neither stored nor logged; the record gets its hash.

import { cleanEmail } from "@dir3/gate/clean";
import { createGate } from "@dir3/gate/gate";
import { isBlank } from "@dir3/gate/text";
import type { RawEmail } from "@dir3/gate/types";
import { cutoffs } from "@dir3/scenes";
import { ConvexError, v } from "convex/values";
import type { LetterView } from "../src/view/types";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { action, env, internalMutation } from "./_generated/server";
import { countOne, type Limit, retried, waitFor } from "./budget";
import { guardPort } from "./guard";
import { modelPort } from "./model";
import { addEntries } from "./record";
import { NEW_SESSION, openSession } from "./sessions";
import { letterView } from "./view";
import { findSession, isKey } from "./visitor";

export type TryItResult =
  | { ok: true; letter: LetterView; ms: number }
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
    await retried(() => ctx.runMutation(internal.tryIt.seal, { sessionId, data: sealed }));
    return { ok: true, letter: letterView(email, reading), ms };
  },
});

type Admission = { ok: true; sessionId: Id<"sessions">; onDeviceOnly: boolean } | { ok: false; retryAfterMs: number };

const EVERYONES_CHECKS: readonly Limit[] = [{ name: "tryItHour" }, { name: "tryItDay" }];

/** Counts a check against the visitor's limit and everyone's. A refused one counts for none and opens no session. */
export const admit = internalMutation({
  args: { key: v.string() },
  handler: async (ctx, { key }): Promise<Admission> => {
    const known = await findSession(ctx, key);
    const visitors: readonly Limit[] = known ? [{ name: "tryIt", key: known._id }] : NEW_SESSION;
    const wait = await waitFor(ctx, [...EVERYONES_CHECKS, ...visitors]);
    if (wait > 0) return { ok: false, retryAfterMs: wait };

    const { session, retryAfterMs } = await openSession(ctx, key);
    if (!session) return { ok: false, retryAfterMs };
    const { _id: sessionId, onDeviceOnly } = session;
    await countOne(ctx, [...EVERYONES_CHECKS, { name: "tryIt", key: sessionId }]);
    return { ok: true, sessionId, onDeviceOnly };
  },
});

export const seal = internalMutation({
  args: { sessionId: v.id("sessions"), data: v.string() },
  handler: async (ctx, { sessionId, data }): Promise<null> => {
    // The session may have been deleted in the meantime.
    if (!(await ctx.db.get("sessions", sessionId))) return null;
    await addEntries(ctx, sessionId, null, [{ kind: "text_checked", data: JSON.parse(data) }]);
    return null;
  },
});
