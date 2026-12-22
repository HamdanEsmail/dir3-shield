// A run of the scene. It goes on one step at a time and lies in its table in between, so every tab shows the same and
// nothing is lost when a page is closed. Each run has its session's next revision: an older one can save nothing.

import { advance, answerQuestion, startRun } from "@dir3/assistant/run";
import type { Advance, MailboxItem, RunState } from "@dir3/assistant/types";
import { createGate } from "@dir3/gate/gate";
import { ModelUnavailable } from "@dir3/gate/model";
import type { AskModel, Source } from "@dir3/gate/types";
import { contacts, cutoffs, invoices, mailboxItem, scene1 } from "@dir3/scenes";
import { ConvexError, type ObjectType, v } from "convex/values";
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
  type QueryCtx,
} from "./_generated/server";
import { guardPort } from "./guard";
import { modelPort } from "./model";
import { addEntries, stepsOfRun } from "./record";
import { emails, readingRow, readingsOf, runOf, type StoredState } from "./view";
import { findSession } from "./visitor";

const runRef = { sessionId: v.id("sessions"), revision: v.number() };
type RunRef = ObjectType<typeof runRef>;

/** The run, if it still goes on. A newer one may have taken its place, or the owner's switch may have ended it. */
async function findRun(ctx: QueryCtx, { sessionId, revision }: RunRef): Promise<Doc<"runs"> | null> {
  const run = await runOf(ctx, sessionId);
  if (run?.revision !== revision) return null;
  const { status }: StoredState = JSON.parse(run.state);
  return status === "running" ? run : null;
}

/** Begins the scene over. The run before it is void from here on; its entries stay in the record. */
export async function begin(
  ctx: MutationCtx,
  session: Doc<"sessions">,
  mode: Source,
  notice: Doc<"runs">["notice"],
): Promise<void> {
  const { _id: sessionId } = session;
  const { email, task } = scene1;
  const revision = session.revision + 1;
  await ctx.db.patch("sessions", sessionId, { revision });

  const run = await runOf(ctx, sessionId);
  if (run) await ctx.db.delete("runs", run._id);
  const reading = (await readingsOf(ctx, sessionId)).find(({ emailId }) => emailId === email.id);
  if (reading) await ctx.db.delete("readings", reading._id);

  await ctx.db.insert("readings", { sessionId, revision, ...readingRow(email, null) });
  const state = JSON.stringify(startRun({ runId: `${sessionId}-${revision}`, task }));
  await ctx.db.insert("runs", { sessionId, revision, mode, notice, state, updatedAt: Date.now() });
  await ctx.scheduler.runAfter(stepDelayMs(), internal.runs.arrive, { sessionId, revision });
}

/** The scene's email has come in and the gate reads it. */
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
      const gate = createGate({ guard: guardPort(env), ask, cutoffs, onDeviceOnly });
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
    await work(run, modelPort(ctx, run.mode));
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
    const mailbox = (await readingsOf(ctx, at.sessionId)).flatMap(({ emailId, state, letter, safe }): MailboxItem[] => {
      const email = emails.find(({ id }) => id === emailId);
      if (!email || state === "checking") return [];
      return [mailboxItem(email, { safe: JSON.parse(safe), check: JSON.parse(letter).check })];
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
    if (run) await keep(ctx, run, JSON.parse(advanced));
    return null;
  },
});

/** Stores a run with its new entries and plans its next step. One that waits for the owner or is over has none. */
async function keep(ctx: MutationCtx, run: Doc<"runs">, { state, events }: Advance): Promise<void> {
  const { _id, sessionId, revision } = run;
  await ctx.db.patch("runs", _id, { state: JSON.stringify(state), updatedAt: Date.now() });
  await addEntries(ctx, sessionId, state.runId, events);
  if (state.status !== "running") return;
  await ctx.scheduler.runAfter(stepDelayMs(), internal.runs.step, { sessionId, revision });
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
 * A live run that cannot go on begins again from the recording. Once the owner has answered it does not: the question
 * would come twice, and so would what a yes sends. Then, like a recorded run, it has failed.
 */
async function giveUp(
  ctx: MutationCtx,
  run: Doc<"runs">,
  reason: string,
  notice: Doc<"runs">["notice"],
): Promise<void> {
  const state: StoredState = JSON.parse(run.state);
  const hasAnswer = (await stepsOfRun(ctx, state.runId)).some(
    ({ kind }) => kind === "owner_yes" || kind === "owner_no",
  );
  const session = await ctx.db.get("sessions", run.sessionId);
  if (session && run.mode === "live" && !hasAnswer) return begin(ctx, session, "recorded", notice);
  const failed: StoredState = { ...state, status: "failed", failure: reason, question: null };
  await ctx.db.patch("runs", run._id, { state: JSON.stringify(failed), updatedAt: Date.now() });
}

/** The time between two steps, so that a visitor can follow them. */
function stepDelayMs(): number {
  const ms = Number(env.STEP_DELAY_MS || 900);
  return Number.isFinite(ms) && ms >= 0 ? ms : 900;
}
