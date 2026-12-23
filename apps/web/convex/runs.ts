// A run of a scene. It goes on one step at a time and lies in its table in between, so every tab shows the same and
// nothing is lost when a page is closed. Each run has its session's next revision: an older one can save nothing.

import { MINUTE } from "@convex-dev/rate-limiter";
import { advance, answerQuestion, startRun } from "@dir3/assistant/run";
import type { Advance, MailboxItem, RunState } from "@dir3/assistant/types";
import { cleanEmail } from "@dir3/gate/clean";
import { createGate, type Reading } from "@dir3/gate/gate";
import { ModelUnavailable } from "@dir3/gate/model";
import { safeEmail } from "@dir3/gate/passages";
import { inspect } from "@dir3/gate/private-data";
import type { AskModel, SafeEmail, Source } from "@dir3/gate/types";
import { contacts, cutoffs, invoices, mailboxItem, scene1, scene2 } from "@dir3/scenes";
import { ConvexError, v } from "convex/values";
import { outgoingOf } from "../src/view/mail";
import type { SceneNumber } from "../src/view/types";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  type ActionCtx,
  env,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  type MutationCtx,
} from "./_generated/server";
import { guardPort } from "./guard";
import { modelPort } from "./model";
import { addEntries, stepsOfRun } from "./record";
import { findRun, type RunRef, runRef } from "./running";
import { emails, readingRow, readingsOf, runOf, sceneOf, type StoredState } from "./view";
import { findSession } from "./visitor";

/** Begins a scene, also over again. The run before it is void from here on; its entries stay in the record. */
export async function begin(
  ctx: MutationCtx,
  session: Doc<"sessions">,
  scene: SceneNumber,
  mode: Source,
  notice: Doc<"runs">["notice"],
): Promise<void> {
  const { _id: sessionId } = session;
  const { task } = scene === 1 ? scene1 : scene2;
  const revision = session.revision + 1;
  await ctx.db.patch("sessions", sessionId, { revision });

  const run = await runOf(ctx, sessionId);
  if (run) await ctx.db.delete("runs", run._id);
  // Scene 1's email comes in again with every run of it. After that it stays in the inbox, once it has been read.
  const reading = (await readingsOf(ctx, sessionId)).find(({ emailId }) => emailId === scene1.email.id);
  if (reading && (scene === 1 || reading.state === "checking")) await ctx.db.delete("readings", reading._id);
  if (scene === 1) await ctx.db.insert("readings", { sessionId, revision, ...readingRow(scene1.email, null) });

  const state = JSON.stringify(startRun({ runId: `${sessionId}-${revision}`, task }));
  const updatedAt = Date.now();
  await ctx.db.insert("runs", { sessionId, revision, scene, mode, notice, state, updatedAt });
  // The email of scene 2 has been in the inbox all along, so there the assistant begins at once.
  await plan(ctx, scene === 1 ? internal.runs.arrive : internal.runs.step, { sessionId, revision, updatedAt });
}

/** More than a step can take: at most it asks the guard and the judge three times each, and then for a translation. */
const STUCK_AFTER_MS = 4 * MINUTE;

/** Plans the next step, and a look at what became of it. Convex may lose an action, but it never loses a mutation. */
async function plan(
  ctx: MutationCtx,
  next: typeof internal.runs.arrive | typeof internal.runs.step,
  { updatedAt, ...at }: RunRef & { updatedAt: number },
): Promise<void> {
  const delay = stepDelayMs();
  await ctx.scheduler.runAfter(delay, next, at);
  await ctx.scheduler.runAfter(delay + STUCK_AFTER_MS, internal.runs.endStuck, { ...at, updatedAt });
}

/** Ends a run that has not moved since then. */
export const endStuck = internalMutation({
  args: { ...runRef, updatedAt: v.number() },
  handler: async (ctx, { updatedAt, ...at }): Promise<null> => {
    const run = await findRun(ctx, at);
    if (run?.updatedAt === updatedAt) await giveUp(ctx, run, "step_failed", "live_failed");
    return null;
  },
});

/** The email of scene 1 has come in and the gate reads it. */
export const arrive = internalAction({
  args: runRef,
  handler: async (ctx, at): Promise<null> => {
    await attempt(ctx, at, async ({ mode, onDeviceOnly }, port) => {
      let failure: unknown = null;
      const ask: AskModel = (request) =>
        port(request).catch((error) => {
          failure = error;
          throw error;
        });
      const reading = await createGate({ guard: guardPort(env), ask, cutoffs, onDeviceOnly }).read(scene1.email);
      // The gate gets by without an answer from Claude. For a live run it means that the recording can say more.
      if (failure && mode === "live") throw failure;
      const row = readingRow(scene1.email, reading);
      await ctx.runMutation(internal.runs.saveReading, {
        ...at,
        row: JSON.stringify(row),
        event: JSON.stringify(reading.event),
      });
    });
    return null;
  },
});

/** One step of the assistant: a question to Claude or one use of a tool. */
export const step = internalAction({
  args: runRef,
  handler: async (ctx, at): Promise<null> => {
    await attempt(ctx, at, async ({ state, mailbox, onDeviceOnly }, ask) => {
      const gate = createGate({ guard: guardPort(env), ask, cutoffs, onDeviceOnly, inspect });
      const advanced = await advance(JSON.parse(state), JSON.parse(mailbox), { gate, ask, contacts, invoices });
      await ctx.runMutation(internal.runs.save, { ...at, advanced: JSON.stringify(advanced) });
    });
    return null;
  },
});

interface Loaded {
  mode: Source;
  onDeviceOnly: boolean;
  /** JSON of the RunState, and of the MailboxItems. */
  state: string;
  mailbox: string;
}

/** Does something for a run with the model that it goes by. When that fails, the run is told why. */
async function attempt(ctx: ActionCtx, at: RunRef, work: (run: Loaded, ask: AskModel) => Promise<void>): Promise<void> {
  const run = await ctx.runQuery(internal.runs.load, at);
  if (!run) return;
  try {
    await work(run, modelPort(ctx, run.mode, at));
  } catch (error) {
    // The message of any other error could quote an email, so it goes nowhere.
    const reason = error instanceof ModelUnavailable ? error.reason : "step_failed";
    await ctx.runMutation(internal.runs.fail, { ...at, reason });
  }
}

export const load = internalQuery({
  args: runRef,
  handler: async (ctx, at): Promise<Loaded | null> => {
    const run = await findRun(ctx, at);
    const session = run && (await ctx.db.get("sessions", at.sessionId));
    if (!session) return null;
    const mailbox = (await readingsOf(ctx, at.sessionId)).flatMap((reading): MailboxItem[] => {
      const { emailId, state, flagged } = reading;
      const email = emails.find(({ id }) => id === emailId);
      if (!email || state === "checking") return [];
      // In scene 2 the assistant has the same five emails every time, whether scene 1 was played before or not.
      if (sceneOf(run) === 2 && email === scene1.email) return [];
      // Of an email that waited in the inbox only the decision is stored. Of a stopped one nothing would pass here.
      const safe: SafeEmail = JSON.parse(reading.safe) ?? safeEmail(cleanEmail(email), flagged, null);
      const check = { flagged } as Reading["check"]; // all that is asked of it
      return [mailboxItem(email, { safe, check })];
    });
    const { mode, state } = run;
    return { mode, onDeviceOnly: session.onDeviceOnly, state, mailbox: JSON.stringify(mailbox) };
  },
});

/** Keeps what the gate made of the scene's email. Then the assistant begins. */
export const saveReading = internalMutation({
  args: { ...runRef, row: v.string(), event: v.string() },
  handler: async (ctx, { row, event, ...at }): Promise<null> => {
    const run = await findRun(ctx, at);
    if (!run) return null;
    const read: ReturnType<typeof readingRow> = JSON.parse(row);
    const reading = (await readingsOf(ctx, at.sessionId)).find(({ emailId }) => emailId === read.emailId);
    if (reading) await ctx.db.patch("readings", reading._id, read);
    await keep(ctx, run, { state: JSON.parse(run.state), events: [JSON.parse(event)] });
    return null;
  },
});

export const save = internalMutation({
  args: { ...runRef, advanced: v.string() },
  handler: async (ctx, { advanced, ...at }): Promise<null> => {
    const run = await findRun(ctx, at);
    if (!run) return null;
    const next: Advance = JSON.parse(advanced);
    // It has failed when Claude declined or did not finish. The recording can say more.
    if (next.state.status === "failed" && (await beginAgain(ctx, run, "live_failed"))) return null;
    await keep(ctx, run, next);
    return null;
  },
});

/** Stores a run with its new entries and plans its next step. One that waits for the owner or is over has none. */
async function keep(ctx: MutationCtx, run: Doc<"runs">, { state, events }: Advance): Promise<void> {
  const { _id, sessionId, revision } = run;
  const { question } = state;
  const updatedAt = Date.now();
  await ctx.db.patch("runs", _id, {
    state: JSON.stringify(state),
    updatedAt,
    // The sheet goes on showing the message when the question is answered.
    ...(sceneOf(run) === 2 && question && { outgoing: JSON.stringify(outgoingOf(question)) }),
  });
  await addEntries(ctx, sessionId, state.runId, events);
  if (state.status === "running") await plan(ctx, internal.runs.step, { sessionId, revision, updatedAt });
}

type Answer = { key: string; questionId: string; answer: "yes" | "no" };

/** The owner's answer. It counts only for the question that is open now. */
export const answer = mutation({
  handler: async (ctx, { key, questionId, answer }: Answer): Promise<"taken" | "late"> => {
    if (typeof questionId !== "string" || !["yes", "no"].includes(answer)) throw new ConvexError("bad_arguments");
    const session = await findSession(ctx, key);
    const run = session && (await runOf(ctx, session._id));
    const answered = run && answerQuestion(JSON.parse(run.state), questionId, answer);
    if (!answered) return "late";
    await keep(ctx, run, answered);
    return "taken";
  },
});

export const fail = internalMutation({
  args: { ...runRef, reason: v.string() },
  handler: async (ctx, { reason, ...at }): Promise<null> => {
    const run = await findRun(ctx, at);
    if (run) await giveUp(ctx, run, reason, "live_failed");
    return null;
  },
});

/** Mail stays on the device from now on, so a live run that is not over cannot go on. */
export async function endLiveRun(ctx: MutationCtx, sessionId: Id<"sessions">): Promise<void> {
  const run = await runOf(ctx, sessionId);
  if (run?.mode !== "live") return;
  const { status }: StoredState = JSON.parse(run.state);
  if (status === "running" || status === "waiting") await giveUp(ctx, run, "device_only", null);
}

/**
 * A live run that cannot go on begins again from the recording. Once the owner has answered or something has gone out
 * it does not: the question or the message would come twice. Tells whether it has begun again.
 */
async function beginAgain(ctx: MutationCtx, run: Doc<"runs">, notice: Doc<"runs">["notice"]): Promise<boolean> {
  if (run.mode !== "live") return false;
  const state: StoredState = JSON.parse(run.state);
  const hasAnswer = (await stepsOfRun(ctx, state.runId)).some(
    ({ kind }) => kind === "owner_yes" || kind === "owner_no",
  );
  const hasSent = state.done.some(({ kind }) => kind === "send" || kind === "forward");
  const session = await ctx.db.get("sessions", run.sessionId);
  if (!session || hasAnswer || hasSent) return false;
  await begin(ctx, session, sceneOf(run), "recorded", notice);
  return true;
}

/** Ends a run that cannot go on. When it does not begin again, it has failed, like a recorded one. */
async function giveUp(
  ctx: MutationCtx,
  run: Doc<"runs">,
  reason: string,
  notice: Doc<"runs">["notice"],
): Promise<void> {
  if (await beginAgain(ctx, run, notice)) return;
  const state: StoredState = JSON.parse(run.state);
  const failed: StoredState = { ...state, status: "failed", failure: reason, question: null };
  await ctx.db.patch("runs", run._id, { state: JSON.stringify(failed), updatedAt: Date.now() });
}

/** The time between two steps. The page shows them at a pace of its own (src/view/show.ts), so it is short. */
function stepDelayMs(): number {
  const ms = Number(env.STEP_DELAY_MS || 200);
  return Number.isFinite(ms) && ms >= 0 ? ms : 200;
}
