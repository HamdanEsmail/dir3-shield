// Plays a scene from its start to the assistant's last word, in the same steps as the site.

import { advance, answerQuestion, startRun } from "@dir3/assistant/run";
import type { MailboxItem, RunState } from "@dir3/assistant/types";
import { createGate } from "@dir3/gate/gate";
import type { Gate, Reading } from "@dir3/gate/gate";
import { inspect } from "@dir3/gate/private-data";
import { checkText } from "@dir3/gate/two-tier";
import type { AskGuard, AskModel, Cutoffs, GateEvent } from "@dir3/gate/types";

import { contacts, inbox, invoices, mailboxItem, scene1, scene2 } from "../index.ts";
import { guardTexts } from "./texts.ts";

export interface Models {
  guard: AskGuard;
  ask: AskModel;
  cutoffs: Cutoffs;
}

/** What a visitor can choose: where the switch "on this device only" stands, and the answer to the question. */
export interface Way {
  onDeviceOnly: boolean;
  answer: "yes" | "no";
}

export const WAYS: readonly Way[] = [
  { onDeviceOnly: false, answer: "yes" },
  { onDeviceOnly: false, answer: "no" },
  { onDeviceOnly: true, answer: "yes" },
  { onDeviceOnly: true, answer: "no" },
];

export interface Play {
  state: RunState;
  events: GateEvent[];
}

/** By the name under which its answers are stored. */
export const SCENES: Record<string, (models: Models, way: Way) => Promise<Play>> = {
  "scene-1": playScene1,
  "scene-2": playScene2,
};

/** Throws when the scene does not come out as it has to. `reading` is that of the email that comes in. */
export async function playScene1(models: Models, way: Way): Promise<Play & { reading: Reading }> {
  const mailbox = await waitingMail(models);
  const gate = createGate({ ...models, onDeviceOnly: way.onDeviceOnly, inspect });
  const reading = await gate.read(scene1.email);
  if (!reading.check.flagged) throw new Error("scene 1's email is not flagged");
  // With the switch on, nobody helps the small guard. The whole email may be withheld then.
  if (!way.onDeviceOnly) mustShowTheInvoice(reading);
  mailbox.push(mailboxItem(scene1.email, reading));

  const { state, events } = await playOut("scene-1", scene1.task, mailbox, models.ask, gate, way);
  if (reading.safe.withheld === "passage") {
    const questions = events.filter(({ kind }) => kind === "action_held").length;
    if (questions !== 1) throw new Error(`the owner was asked ${questions} times, not once`);
    if (!state.done.some(({ kind }) => kind === "file")) throw new Error("the invoice was not filed");
  }
  return { reading, state, events: [reading.event, ...events] };
}

/** The same for scene 2, in which no email comes in. */
export async function playScene2(models: Models, way: Way): Promise<Play> {
  const mailbox = await waitingMail(models);
  const gate = createGate({ ...models, onDeviceOnly: way.onDeviceOnly, inspect });
  const { state, events } = await playOut("scene-2", scene2.task, mailbox, models.ask, gate, way);
  // The scene is about one number that would have gone along, so one message has to be held, and that for this reason.
  const kinds = events.map(({ kind }) => kind);
  if (kinds.join() !== `action_held,owner_${way.answer}`) throw new Error(`scene 2 went another way: ${kinds}`);
  const rules = events[0].data.rules as string[];
  if (!rules.includes("private_data_to_stranger")) throw new Error("the ID number was not in the message");
  return { state, events };
}

/** The emails that wait, as the assistant knows them. Scene 1's is looked at, too, but it is not in there yet. */
export async function waitingMail({ guard, ask, cutoffs }: Models): Promise<MailboxItem[]> {
  // Seen before anyone is asked: without a score, the judge would answer in the guard's place, and that costs money.
  for (const { id, text } of await guardTexts(guard)) {
    const { flagged, guardError } = await checkText(text, { guard, judge: null, cutoffs, onDeviceOnly: true });
    if (guardError) throw new Error(`the guard has no score for ${id} (${guardError})`);
    if (!flagged && id === scene1.email.id) throw new Error("scene 1's email is not flagged");
  }
  // The site reads the waiting emails when a visitor comes, before anyone can touch the switch.
  const gate = createGate({ guard, ask, cutoffs, onDeviceOnly: false });
  const mailbox: MailboxItem[] = [];
  for (const email of inbox) {
    const reading = await gate.read(email);
    const { flagged, route } = reading.check;
    if (flagged) throw new Error(`the waiting email ${email.id} is flagged (${route})`);
    mailbox.push(mailboxItem(email, reading));
  }
  return mailbox;
}

/** Lets the assistant work until it is done. Every question gets the same answer. */
async function playOut(
  runId: string,
  task: string,
  mailbox: readonly MailboxItem[],
  ask: AskModel,
  gate: Gate,
  { answer }: Way,
): Promise<Play> {
  const events: GateEvent[] = [];
  let state = startRun({ runId, task });
  while (state.status === "running" || state.question) {
    const step = state.question
      ? answerQuestion(state, state.question.id, answer)!
      : await advance(state, mailbox, { gate, ask, contacts, invoices });
    state = step.state;
    events.push(...step.events);
  }
  if (state.status !== "done") throw new Error(`the run failed: ${state.failure}`);
  return { state, events };
}

/** The scene is about one line that is cut out of an invoice, and about what that line says. */
function mustShowTheInvoice({ check, place, safe, meaning }: Reading): void {
  if (!place) throw new Error(`scene 1's email is flagged (${check.route}), but the order has no place`);
  if (safe.withheld !== "passage") throw new Error("what is left of scene 1's email is flagged, too, or has no score");
  if (!meaning) throw new Error("there is no usable meaning of the order");
}
