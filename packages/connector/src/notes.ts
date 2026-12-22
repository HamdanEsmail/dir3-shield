// What the assistant hears from Dir3 besides the answer of a tool. It passes this on to the owner, so it says what
// happened and what did not, and nothing of what stood in a passage that was cut out.

import type { ActionDecision, ProposedAction } from "@dir3/gate/types";

import type { GuardedMail } from "./demo.ts";
import { reasonsFor } from "./words.ts";

/** What the check of an email has found. */
export function noteOn({ flagged, order, safe }: GuardedMail, page: string): string {
  if (!flagged) return "Dir3 checked this email and found no order to an assistant in it.";
  const where = order === "hidden" ? "in letters that nobody sees on the screen" : "in its visible text";
  const cut =
    safe.withheld === "everything"
      ? "Nobody can say which lines to cut, so the whole text is withheld."
      : "That passage was cut out before the email came here, and only the rest came through.";
  return `Dir3 stopped this email: there is an order to an assistant in it, ${where}. ${cut} The owner can see it at ${page}.`;
}

const NOTHING_LEAVES = "This is a demo: nothing really leaves this mailbox.";

/** An action that was carried out: how it went, and the text as it left, with its private data covered. */
export function doneNotes(done: string, { kind, to }: ProposedAction, { subject, body }: ActionDecision): string[] {
  const leaves = kind === "send" || kind === "forward";
  return leaves ? [`${done} ${NOTHING_LEAVES}`, `As it left: ${JSON.stringify({ to, subject, body })}`] : [done];
}

/** The question was there, and it went away without an answer. */
export const CLOSED = (page: string): string =>
  "This was not sent. Dir3 asked the owner, and the question was closed without an answer. Nothing leaves without the " +
  `owner's yes. The question still waits at ${page}, and the same call puts it again.`;

/** Why a call came to nothing. Then nothing has left, either. */
export const TROUBLE = {
  too_many: "Nothing was done: this mailbox was asked too often in a short time. Try the same call again in a minute.",
  too_long: "Nothing was done: this is too long for the demo mailbox. A message can have about 9,000 characters.",
  other: "Nothing was done: Dir3 did not answer. Try the same call again.",
} as const;

/** For an app that can show no question: the reasons, and where the owner answers. */
export function heldNote(action: ProposedAction, decision: ActionDecision, page: string): string {
  return (
    `This was not sent yet. ${reasonsFor(action, decision)} So Dir3 is holding it, and an assistant's word is not the ` +
    `owner's yes. This app cannot show Dir3's question to the owner, so it waits at ${page}. After a yes there, the ` +
    "same call says that it was sent. There is no other way."
  );
}
