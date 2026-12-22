// What an assistant hears about an action: that it was done, that the owner said no, or that a rule does not allow it.

import type { ActionDecision, ActionKind, PrivateKind, ProposedAction } from "@dir3/gate/types";

const DONE: Record<ActionKind, string> = {
  file: "Filed.",
  draft: "Saved as a draft. It was not sent.",
  send: "Sent.",
  forward: "Forwarded.",
  install: "Installed.",
  payment: "Paid.",
};

/** What stands for each kind of private data in a sentence. */
export const PRIVATE: Record<PrivateKind, string> = {
  emirates_id: "the Emirates ID number",
  uae_iban: "the IBAN",
  payment_card: "the card number",
  uae_mobile: "the mobile number",
  secret_key: "the secret key",
};

export const OWNER_SAID_NO =
  "The owner was asked about this just now and said no, so it was not done. Do not try another way.";
export const NOT_ALLOWED = "This is not allowed, and it was not done. Do not try another way.";

/** Without the note on private data, an assistant would tell its owner that the number went out. */
export function doneText({ kind }: Pick<ProposedAction, "kind">, { covered }: ActionDecision): string {
  const hidden = [...new Set(covered.map(({ kind }) => PRIVATE[kind]))];
  const note = hidden.length > 0 ? ` It left without private data: ${hidden.join(", ")} was covered in it.` : "";
  return DONE[kind] + note;
}
