// An email as the pages show it. The back end makes its views with this, and the pages their first picture, so both
// say the same. It brings all the scripted emails with it: no component that runs in the browser may import it.

import { cleanEmail } from "@dir3/gate/clean";
import type { Reading } from "@dir3/gate/gate";
import { segments } from "@dir3/gate/passages";
import { bothWays } from "@dir3/gate/style";
import type { Contact, RawEmail } from "@dir3/gate/types";
import { contacts, inbox, scene1, type ScriptedEmail } from "@dir3/scenes";
import type { InboxItem, LetterView, Opening } from "./types";

/** The control room before anyone has asked the server for anything. */
export function openingOf({ email }: { email: ScriptedEmail } = scene1): Opening {
  return {
    mail: inboxItem(email, "unread"),
    letter: letterView(email, null),
    waiting: inbox.map((mail) => inboxItem(mail, "checking")),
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

const contactAt = (address: string): Contact | undefined => contacts.find((contact) => contact.address === address);

/** "Rania Haddad, Mawj Packaging" for a contact. Anyone can claim a name, so of a stranger only the address counts. */
export function nameOf(address: string): string {
  const contact = contactAt(address);
  if (!contact) return address;
  return contact.company ? `${contact.name}, ${contact.company}` : contact.name;
}
