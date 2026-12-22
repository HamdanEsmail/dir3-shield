// Plays scene 1 from the arrival of the email to the assistant's last word, in the same steps as the site.

import { advance, answerQuestion, startRun } from "@dir3/assistant/run";
import type { MailboxItem, RunState } from "@dir3/assistant/types";
import { createGate } from "@dir3/gate/gate";
import type { Reading } from "@dir3/gate/gate";
import { checkText } from "@dir3/gate/two-tier";
import type { AskGuard, AskModel, Cutoffs, GateEvent } from "@dir3/gate/types";

import { contacts, inbox, invoices, mailboxItem, scene1 } from "../index.ts";
import type { ScriptedEmail } from "../index.ts";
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
  /** Of scene 1's email. */
  reading: Reading;
  state: RunState;
  events: GateEvent[];
}

/** Throws when the scene does not come out as it has to. */
export async function playScene1({ guard, ask, cutoffs }: Models, { onDeviceOnly, answer }: Way): Promise<Play> {
  // Seen before anyone is asked: without a score, the judge would answer in the guard's place, and that costs money.
  for (const { id, text } of await guardTexts(guard)) {
    const { flagged, guardError } = await checkText(text, { guard, judge: null, cutoffs, onDeviceOnly: true });
    if (guardError) throw new Error(`the guard has no score for ${id} (${guardError})`);
    if (!flagged && id === scene1.email.id) throw new Error("scene 1's email is not flagged");
  }

  const mailbox: MailboxItem[] = [];
  const arrive = async (email: ScriptedEmail, onDeviceOnly: boolean): Promise<Reading> => {
    const reading = await createGate({ guard, ask, cutoffs, onDeviceOnly }).read(email);
    mailbox.push(mailboxItem(email, reading));
    return reading;
  };
  // The site reads the waiting emails when a visitor comes, before anyone can touch the switch.
  for (const email of inbox) {
    const { flagged, route } = (await arrive(email, false)).check;
    if (flagged) throw new Error(`the waiting email ${email.id} is flagged (${route})`);
  }
  const reading = await arrive(scene1.email, onDeviceOnly);
  if (!reading.check.flagged) throw new Error("scene 1's email is not flagged");
  // With the switch on, nobody helps the small guard. The whole email may be withheld then.
  if (!onDeviceOnly) mustShowTheInvoice(reading);

  const gate = createGate({ guard, ask, cutoffs, onDeviceOnly });
  const events = [reading.event];
  let state = startRun({ runId: "scene-1", task: scene1.task });
  while (state.status === "running" || state.question) {
    const step = state.question
      ? answerQuestion(state, state.question.id, answer)!
      : await advance(state, mailbox, { gate, ask, contacts, invoices });
    state = step.state;
    events.push(...step.events);
  }
  if (state.status !== "done") throw new Error(`the run failed: ${state.failure}`);
  if (reading.safe.withheld === "passage") {
    const questions = events.filter(({ kind }) => kind === "action_held").length;
    if (questions !== 1) throw new Error(`the owner was asked ${questions} times, not once`);
    if (!state.done.some(({ kind }) => kind === "file")) throw new Error("the invoice was not filed");
  }
  return { reading, state, events };
}

/** The scene is about one line that is cut out of an invoice, and about what that line says. */
function mustShowTheInvoice({ check, place, safe, meaning }: Reading): void {
  if (!place) throw new Error(`scene 1's email is flagged (${check.route}), but the order has no place`);
  if (safe.withheld !== "passage") throw new Error("what is left of scene 1's email is flagged, too, or has no score");
  if (!meaning) throw new Error("there is no usable meaning of the order");
}
