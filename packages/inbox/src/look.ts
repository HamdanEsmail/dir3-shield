// The newest emails and what the check has found in them, as text for the owner's terminal.

import { withoutUnseen } from "@dir3/gate/text";

import type { CheckedMail, Trouble } from "./inbox.ts";

const TROUBLE: Record<Trouble, string> = {
  no_answer: "nobody answered, so it could not be checked",
  refused: "the small guard was unsure, and Claude would not read it",
  too_long: "too long for a check",
  unreadable: "nobody can make out how it is put together",
};

export function table(mails: readonly CheckedMail[]): string {
  if (mails.length === 0) return "The inbox is empty.";
  const senders = mails.map(({ address }) => inOneLine(address) || "(no address)");
  const width = Math.max(...senders.map(({ length }) => length));
  // In the owner's own time, as the mail app shows it.
  const clock = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
  const rows = mails.flatMap((mail, i) => {
    const { flagged, receivedAt, safe } = mail;
    const time = clock.format(new Date(receivedAt)).padStart(18);
    const [verdict, sender, subject] = [flagged ? "STOPPED" : "cleared", senders[i].padEnd(width), safe.subject];
    return [`${verdict}  ${time}  ${sender}  ${inOneLine(subject)}`, ...why(mail)];
  });
  const stopped = mails.filter(({ flagged }) => flagged).length;
  return [...rows, "", `${mails.length} read, ${stopped} stopped.`].join("\n");
}

/** A terminal obeys some characters, and an address comes from outside like everything else in an email. */
const inOneLine = (text: string): string => withoutUnseen(text).replace(/\s+/g, " ");

/** One more line under an email that was stopped. */
function why({ order, trouble, meaning }: CheckedMail): string[] {
  if (trouble) return [`         ${TROUBLE[trouble]}`];
  if (!order) return [];
  const where = order === "hidden" ? "in letters that nobody sees" : "in plain sight";
  return [`         a command to your assistant, ${where}${meaning ? `: ${inOneLine(meaning.en)}` : ""}`];
}
