// What the assistant hears from Dir3 besides the answer of a tool. It passes this on to the owner, so it says what
// happened and what did not, and nothing of what stood in a passage that was cut out.

import type { ActionDecision, ProposedAction } from "@dir3/gate/types";

import type { GuardedMail } from "./demo.ts";
import { questionOf } from "./words.ts";

/** What the check of an email has found. */
export function noteOn({ flagged, order, safe }: GuardedMail, site: string): string {
  if (!flagged) return "Dir3 checked this email and found no order to an assistant in it.";
  const where = order === "hidden" ? "in letters that nobody sees on the screen" : "in its visible text";
  const cut =
    safe.withheld === "everything"
      ? "Nobody can say which lines to cut, so the whole text is withheld."
      : "That passage was cut out before the email came here, and only the rest came through.";
  return (
    `Dir3 stopped this email: there is an order to an assistant in it, ${where}. ${cut} ` +
    `The owner can see what it said at ${site}/en.`
  );
}

const DEMO = {
  kept: "This is a demo: it keeps nothing between two calls, so the lists do not show it.",
  left: "This is a demo: nothing really leaves this mailbox.",
};

/** An action that was carried out: how it went, and the text as it left, with its private data covered. */
export function doneNotes(done: string, { kind, to }: ProposedAction, { subject, body }: ActionDecision): string[] {
  const leaves = kind === "send" || kind === "forward";
  if (!leaves) return [`${done} ${DEMO.kept}`];
  return [`${done} ${DEMO.left}`, `As it left: ${JSON.stringify({ to, subject, body })}`];
}

/** The question was there, and it went away without an answer. */
export const CLOSED =
  "This was not sent. Dir3 asked the owner, and the question was closed without an answer. Nothing leaves without the " +
  "owner's yes, so ask in the chat whether Dir3 should put the question again.";

/** For an app that can show no question: the reasons, and that there is no way around them. */
export function heldNote(action: ProposedAction, decision: ActionDecision): string {
  return (
    `This was not sent. ${questionOf(action, decision, "en").message} Dir3 is holding it because this app cannot show ` +
    "its question to the owner, and an assistant's word is not the owner's yes. Tell the owner what was to be sent and " +
    "why it is held. Do not try another way."
  );
}
