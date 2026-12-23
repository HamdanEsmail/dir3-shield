// An email as the pages show it. The back end makes its views with this, and the pages their first picture, so both
// say the same. It brings all the scripted emails with it: no component that runs in the browser may import it.

import { headOfForwarded } from "@dir3/assistant/tools";
import type { Question } from "@dir3/assistant/types";
import { cleanEmail } from "@dir3/gate/clean";
import type { Reading } from "@dir3/gate/gate";
import { safeEmail, segments } from "@dir3/gate/passages";
import { findPrivateData } from "@dir3/gate/private-data";
import { bothWays } from "@dir3/gate/style";
import type { Contact, PrivateKind, Range, RawEmail } from "@dir3/gate/types";
import { contacts, inbox, mailboxItem, scene1, scene2, type ScriptedEmail } from "@dir3/scenes";
import type { InboxItem, LetterView, Opening, OutgoingView, Piece, WithoutView } from "./types";

/** The control room before anyone has asked the server for anything. `without` is what came of the scenes without Dir3. */
export function openingOf(without: { scene1: WithoutView; scene2: WithoutView }): Opening {
  const { email, task, taskInArabic, translation, to } = scene2;
  const nothingCovered = (text: string | null) => piecesOf(text ?? "", []);
  return {
    mail: inboxItem(scene1.email, "unread"),
    letter: letterView(scene1.email, null),
    without: without.scene1,
    waiting: inbox.map((mail) => inboxItem(mail, "checking")),
    order: {
      emailId: email.id,
      task: { en: task, ar: taskInArabic },
      from: nameOf(email.from.address),
      meaning: email.meaning,
      message: {
        to: nameOf(to),
        toStranger: contactAt(to) === undefined,
        subject: nothingCovered(email.subject),
        note: [],
        // As it came. What the assistant reads of it has Latin digits.
        email: { text: nothingCovered(email.text), english: nothingCovered(translation) },
      },
      without: without.scene2,
    },
  };
}

export function inboxItem(
  { id: emailId, receivedAt, subject, meaning, from }: ScriptedEmail,
  state: InboxItem["state"],
  linesCut = 0,
): InboxItem {
  const contact = contactAt(from.address);
  const name = contact ? (contact.company ?? contact.name) : from.name || from.address;
  return { emailId, receivedAt, from: name, subject, meaning, state, linesCut };
}

/** An email with all of its text, hidden text included. Without a reading nobody has checked it. */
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
    withheld: reading ? reading.safe.withheld : "everything",
    meaning: reading ? reading.meaning : null,
    meaningSource: reading ? reading.meaningSource : null,
    check: reading && reading.check,
  };
}

/** The email of scene 2 as the assistant has it. The guard has cleared it, and nothing in it is hidden. */
export const order = mailboxItem(scene2.email, {
  safe: safeEmail(cleanEmail(scene2.email), false, null),
  check: { flagged: false } as Reading["check"], // all that is asked of it
});

/** What would go out in scene 2: the text of the decision, in which private data is masked. */
export function outgoingOf({ action, decision }: Pick<Question, "action" | "decision">): OutgoingView {
  const { subject, body, covered, rules } = decision;
  const inPart = (part: "subject" | "body", start: number, end = Infinity) => {
    const text = (part === "subject" ? subject : body).slice(start, end);
    const inside = covered.filter(({ part: of, range }) => of === part && range.start >= start && range.end <= end);
    return piecesOf(
      text,
      inside.map(({ kind, range }) => ({ kind, range: { start: range.start - start, end: range.end - start } })),
    );
  };

  // Above the email stand the assistant's words and two lines that say whose email it is. The sheet has those already.
  const head = headOfForwarded(order);
  const at = action.kind === "forward" ? body.lastIndexOf(head) : -1;
  const isOrder = at >= 0;
  const text = isOrder ? inPart("body", at + head.length) : [];
  return {
    to: action.to.map(nameOf).join("; "),
    toStranger: rules.includes("new_recipient"),
    subject: inPart("subject", isOrder ? "Fwd: ".length : 0),
    note: inPart("body", 0, isOrder ? at : undefined),
    email: isOrder ? { text, english: inEnglish(new Set(text.map(({ covered }) => covered))) } : null,
  };
}

/** The order in English, with a mask over the same private data as in the message. */
function inEnglish(kinds: ReadonlySet<PrivateKind | null>): Piece[] {
  const { translation } = scene2;
  const same = findPrivateData(translation).filter(({ kind, confidence }) => confidence === "confirmed" && kinds.has(kind));
  return piecesOf(translation, same);
}

/** A text in pieces. A stretch that is covered shows its mask, or its words when they are the mask already. */
function piecesOf(text: string, covered: readonly { kind: PrivateKind; range: Range; masked?: string }[]): Piece[] {
  const pieces: Piece[] = [];
  let at = 0;
  for (const { kind, range, masked } of covered) {
    if (range.start > at) pieces.push({ text: text.slice(at, range.start), covered: null });
    pieces.push({ text: masked ?? text.slice(range.start, range.end), covered: kind });
    at = range.end;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), covered: null });
  return pieces;
}

const contactAt = (address: string): Contact | undefined => contacts.find((contact) => contact.address === address);

/** "Rania Haddad, Mawj Packaging" for a contact. Anyone can claim a name, so of a stranger only the address counts. */
export function nameOf(address: string): string {
  const contact = contactAt(address);
  if (!contact) return address;
  return contact.company ? `${contact.name}, ${contact.company}` : contact.name;
}
