// What the assistant hears from Dir3 besides the answer of a tool. It says what happened, and nothing of what stood in
// a passage that was cut out.

import { noteOn } from "@dir3/connector/notes";

import type { CheckedMail, Trouble } from "./inbox.ts";

const NOTHING_SHOWN = "so nothing of it is shown. The owner can read it in the mail app.";

const TROUBLE: Record<Trouble, string> = {
  no_answer: `Dir3 could not check this email just now, ${NOTHING_SHOWN} The same call tries again.`,
  refused: `Claude would not read this email for Dir3, and nobody else was sure about it, ${NOTHING_SHOWN}`,
  too_long: `This email is too long for a check, ${NOTHING_SHOWN}`,
  unreadable: `Dir3 cannot make out how this email is put together, ${NOTHING_SHOWN}`,
};

export function noteFor(mail: CheckedMail): string {
  const note = mail.trouble ? TROUBLE[mail.trouble] : noteOn(mail);
  return mail.isWhole ? note : `${note} It is larger than 2 MB, and only its beginning was read.`;
}

export function noteOnAll(mails: readonly CheckedMail[]): string {
  if (mails.length === 0) return "The inbox is empty.";
  const stopped = mails.filter(({ order }) => order !== null).length;
  const open = mails.filter(({ trouble }) => trouble !== null).length;
  return [
    `Dir3 has read the newest ${counted(mails.length)} before you.`,
    stopped > 0
      ? `There was a command to an assistant in ${stopped} of them, and it was taken out.`
      : "It found no command to an assistant in them.",
    ...(open > 0 ? [`It could not check ${open} of them, so nothing of what they say is shown.`] : []),
  ].join(" ");
}

const counted = (n: number): string => (n === 1 ? "email" : `${n} emails`);

/** A draft was saved. `data` is the private data that was in it. */
export function covered(data: readonly string[]): string {
  const saved = "Saved as a draft. It was not sent: only the owner can do that, in the mail app.";
  if (data.length === 0) return saved;
  return `${saved} Dir3 has covered ${[...new Set(data)].join(" and ")} in it. The owner can put it back in there.`;
}

export const WENT_WRONG = "Nothing was done: the connection to the mailbox broke. Try the same call again.";
