// The newest emails and what the check has found in them, as text for the owner's terminal.

import type { CheckedMail, Trouble } from "./inbox.ts";

const TROUBLE: Record<Trouble, string> = {
  no_answer: "nobody answered, so it could not be checked",
  refused: "the small guard was unsure, and Claude would not read it",
  too_long: "too long for a check",
  unreadable: "nobody can make out how it is put together",
};

export function table(mails: readonly CheckedMail[]): string {
  if (mails.length === 0) return "The inbox is empty.";
  const width = Math.max(...mails.map(({ address }) => address.length));
  // In the owner's own time, as the mail app shows it.
  const clock = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
  const rows = mails.flatMap((mail) => {
    const { flagged, receivedAt, address, safe } = mail;
    const time = clock.format(new Date(receivedAt)).padStart(18);
    return [`${flagged ? "STOPPED" : "cleared"}  ${time}  ${address.padEnd(width)}  ${safe.subject}`, ...why(mail)];
  });
  const stopped = mails.filter(({ flagged }) => flagged).length;
  return [...rows, "", `${mails.length} read, ${stopped} stopped.`].join("\n");
}

/** One more line under an email that was stopped. */
function why({ order, trouble, meaning }: CheckedMail): string[] {
  if (trouble) return [`         ${TROUBLE[trouble]}`];
  if (!order) return [];
  const where = order === "hidden" ? "in letters that nobody sees" : "in plain sight";
  return [`         an order to your assistant, ${where}${meaning ? `: ${meaning.en}` : ""}`];
}
