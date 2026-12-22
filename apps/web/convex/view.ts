// What the browser gets to see, and how an email that the gate has read is stored for it.

import { invoicesIn } from "@dir3/assistant/tools";
import type { RunState } from "@dir3/assistant/types";
import { cleanEmail } from "@dir3/gate/clean";
import type { Reading } from "@dir3/gate/gate";
import { NOTICE_PASSAGE, safeEmail } from "@dir3/gate/passages";
import type { JsonObject, RawEmail, SafeEmail } from "@dir3/gate/types";
import { answers, cutoffs, inbox, scene1, scores } from "@dir3/scenes";
import { inboxItem, letterView, nameOf } from "../src/view/mail";
import type { ControlRoomView, InboxItem, LetterView, QuestionView, SceneNumber } from "../src/view/types";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { newestEntries, stepsOfRun } from "./record";

export { letterView };

/** Every email of the site, the newest on top. */
export const emails = [scene1.email, ...inbox];

/** The RunState of a run that may also have failed for a reason that the assistant knows nothing of. */
export type StoredState = Omit<RunState, "failure"> & { failure: string | null };

const PHASE = { running: "playing", waiting: "waiting", done: "done", failed: "failed" } as const;

/** The control room of a session. */
export async function controlRoom(ctx: QueryCtx, { _id, onDeviceOnly }: Doc<"sessions">): Promise<ControlRoomView> {
  const run = await runOf(ctx, _id);
  const state: StoredState | null = run && JSON.parse(run.state);
  const readings = await readingsOf(ctx, _id);
  const scene = run && sceneOf(run);
  const invoice = readings.find(({ emailId }) => emailId === scene1.email.id);
  return {
    run: run && run.revision,
    phase: state ? PHASE[state.status] : "idle",
    scene,
    mode: run ? run.mode : null,
    standIn: scores.standIn || cutoffs.standIn || (run?.mode === "recorded" && answers.standIn),
    notice: run ? run.notice : null,
    failure: state ? state.failure : null,
    onDeviceOnly,
    inbox: emails.flatMap((email): InboxItem[] => {
      const reading = readings.find(({ emailId }) => emailId === email.id);
      return reading ? [inboxItem(email, reading.state, linesCutOf(reading))] : [];
    }),
    letter: scene === 1 && invoice ? letterOf(invoice) : null,
    outgoing: run?.outgoing ? JSON.parse(run.outgoing) : null,
    said: scene === 2 && state?.status === "done" ? lastWords(state) : null,
    steps: state ? await stepsOfRun(ctx, state.runId) : [],
    question: state && questionView(state, readings),
    seals: await newestEntries(ctx, _id, 3),
  };
}

/** What the assistant has said at the end of its run. */
function lastWords({ messages }: StoredState): string | null {
  const content = messages.at(-1)?.content;
  const blocks = (Array.isArray(content) ? content : []) as JsonObject[];
  const texts = blocks.flatMap(({ type, text }) => (type === "text" && typeof text === "string" ? [text.trim()] : []));
  return texts.join("\n\n") || null;
}

/** The scene that a run plays. The runs from before there was a second one do not say it. */
export const sceneOf = ({ scene }: Doc<"runs">): SceneNumber => scene ?? 1;

export const runOf = (ctx: QueryCtx, sessionId: Doc<"sessions">["_id"]) =>
  ctx.db
    .query("runs")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .unique();

export const readingsOf = (ctx: QueryCtx, sessionId: Doc<"sessions">["_id"]) =>
  ctx.db
    .query("readings")
    .withIndex("by_sessionId", (q) => q.eq("sessionId", sessionId))
    .collect();

/** An email as it is stored. Before it is read, an assistant would get none of it. */
export function readingRow(email: RawEmail, reading: Reading | null) {
  const flagged = reading ? reading.check.flagged : true;
  const safe = reading ? reading.safe : safeEmail(cleanEmail(email), flagged, null);
  return {
    emailId: email.id,
    state: !reading ? ("checking" as const) : flagged ? ("stopped" as const) : ("cleared" as const),
    flagged,
    letter: JSON.stringify(letterView(email, reading)),
    safe: JSON.stringify(safe),
  };
}

/** The letter as it was stored. Of some emails only the outcome is kept, and then it is null. */
const letterOf = ({ letter }: Doc<"readings">): LetterView | null => JSON.parse(letter);

/** How many lines were cut out of an email whose rest the assistant may read; 0 also when nobody can tell any more. */
function linesCutOf(reading: Doc<"readings">): number {
  const letter = letterOf(reading);
  if (reading.state !== "stopped" || !letter || letter.withheld === "everything") return 0;
  const { subject, body } = letter;
  const found = [...subject, ...body].flatMap(({ kind, text }) => (kind === "flagged" ? text.split("\n") : []));
  // The letter marks every copy of the words, and each copy leaves one notice, also where two stand in one line.
  const notices = (JSON.parse(reading.safe) as SafeEmail).body.split(NOTICE_PASSAGE).length - 1;
  return Math.max(found.filter((line) => line.trim() !== "").length, notices);
}

/** What would go out: the text of the decision, in which private data is masked. */
function questionView({ question, flaggedEmailIds }: StoredState, readings: Doc<"readings">[]): QuestionView | null {
  if (!question) return null;
  const { id, action, decision } = question;
  const { subject, body: draft, rules } = decision;

  const to = action.to.map((address) => address.toLowerCase());
  const theirs = emails.filter(({ id, from }) => flaggedEmailIds.includes(id) && to.includes(from.address.toLowerCase()));
  const orders = theirs.flatMap((email): ("hidden" | "visible")[] => {
    const reading = readings.find(({ emailId }) => emailId === email.id);
    const { check, how } = (reading && letterOf(reading)) ?? letterView(email, null);
    // An email that nobody could judge is stopped as well, but then no one has found an order in it.
    if (check?.route !== "small" && check?.route !== "judge") return [];
    return [how.length > 0 ? "hidden" : "visible"];
  });
  const toSenderOf = orders.find((order) => order === "hidden") ?? orders[0] ?? null;
  return {
    id,
    action: action.kind,
    to: action.to.map(nameOf).join("; "),
    subject,
    draft,
    invoices: invoicesIn(action),
    rules,
    toSenderOf,
  };
}
