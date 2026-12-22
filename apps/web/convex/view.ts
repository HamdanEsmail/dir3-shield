// What the browser gets to see, and how an email that the gate has read is stored for it.

import type { Question, RunState } from "@dir3/assistant/types";
import { cleanEmail } from "@dir3/gate/clean";
import type { Reading } from "@dir3/gate/gate";
import { safeEmail, segments } from "@dir3/gate/passages";
import { bothWays } from "@dir3/gate/style";
import type { Contact, RawEmail } from "@dir3/gate/types";
import { answers, contacts, cutoffs, inbox, scene1, scores } from "@dir3/scenes";
import type { ControlRoomView, InboxItem, LetterView, QuestionView } from "../src/view/types";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { newestEntries, stepsOfRun } from "./record";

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
  const sceneReading = readings.find(({ emailId }) => emailId === scene1.email.id);
  return {
    phase: state ? PHASE[state.status] : "idle",
    scene: run ? 1 : null,
    mode: run ? run.mode : null,
    standIn: scores.standIn || cutoffs.standIn || (run?.mode === "recorded" && answers.standIn),
    notice: run ? run.notice : null,
    failure: state ? state.failure : null,
    onDeviceOnly,
    inbox: emails.flatMap((email): InboxItem[] => {
      const reading = readings.find(({ emailId }) => emailId === email.id);
      if (!reading) return [];
      const { id: emailId, receivedAt, subject, meaning, from } = email;
      const contact = contactAt(from.address);
      const name = contact ? (contact.company ?? contact.name) : from.name || from.address;
      return [{ emailId, receivedAt, from: name, subject, meaning, state: reading.state }];
    }),
    letter: sceneReading ? JSON.parse(sceneReading.letter) : null,
    steps: state ? await stepsOfRun(ctx, state.runId) : [],
    question: state?.question ? questionView(state.question) : null,
    seals: await newestEntries(ctx, _id, 3),
  };
}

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

/** An email as the page shows it: all of it, hidden text included. Without a reading it is still being checked. */
export function letterView(email: RawEmail, reading: Reading | null): LetterView {
  const clean = reading ? reading.clean : cleanEmail(email);
  const place = reading ? reading.place : null;
  const inPlace = place ? clean.hidden.filter(({ range }) => range.start < place.end && place.start < range.end) : [];
  return {
    emailId: email.id,
    from: nameOf(email.from.address),
    receivedAt: email.receivedAt,
    subject: segments(clean, place, "subject"),
    body: segments(clean, place, "body"),
    how: inPlace.map(({ how }) => how).reduce(bothWays, []),
    placed: place !== null,
    meaning: reading ? reading.meaning : null,
    meaningSource: reading ? reading.meaningSource : null,
    check: reading && { ...reading.check, low: cutoffs.low, high: cutoffs.high },
  };
}

/** What would go out: the text of the decision, in which private data is masked. */
function questionView({ id, action, decision }: Question): QuestionView {
  const { subject, body: draft, rules } = decision;
  return { id, action: action.kind, to: action.to.map(nameOf).join("; "), subject, draft, rules };
}

const contactAt = (address: string): Contact | undefined => contacts.find((contact) => contact.address === address);

/** "Rania Haddad, Mawj Packaging" for a contact. Anyone can claim a name, so of a stranger only the address counts. */
function nameOf(address: string): string {
  const contact = contactAt(address);
  if (!contact) return address;
  return contact.company ? `${contact.name}, ${contact.company}` : contact.name;
}
