// The mailbox that the connector opens: the invented emails of Anbar Gifts, as the gate has read them. What the guard
// and Claude said about them is stored, so nothing is asked and nothing is paid for.

import type { Office } from "@dir3/assistant/tools";
import type { MailboxItem } from "@dir3/assistant/types";
import { createGate, type Gate, type Reading } from "@dir3/gate/gate";
import { recordedAnswers, recordedGuard } from "@dir3/gate/model";
import { inspect } from "@dir3/gate/private-data";
import type { Contact, GateEvent, RawEmail } from "@dir3/gate/types";
import { answers, contacts, cutoffs, inbox, invoices, mailboxItem, scene1, scores } from "@dir3/scenes";

/** How an order to an assistant stood in an email. */
export type Order = "hidden" | "visible";

/** The same for an email that the gate has read, or null when it has found no command. */
export const orderIn = ({ check, event }: Pick<Reading, "check" | "event">): Order | null =>
  !check.flagged ? null : event.data.hidden === true ? "hidden" : "visible";

/** An email behind the gate, the order that was in it, if there was one, and what the record says. */
export interface GuardedMail extends MailboxItem {
  order: Order | null;
  event: GateEvent;
}

/** All that a connection works with. */
export interface GuardedOffice extends Office {
  mailbox: readonly GuardedMail[];
  contacts: readonly Contact[];
  gate: Pick<Gate, "act">;
}

export async function demoOffice(): Promise<GuardedOffice> {
  const [guard, ask] = [recordedGuard(scores), recordedAnswers(answers)];
  const gate = createGate({ guard, ask, cutoffs, onDeviceOnly: false, inspect });
  const mailbox: GuardedMail[] = [];
  for (const email of [scene1.email, ...inbox]) mailbox.push(await guarded(email, gate));
  return { mailbox, invoices, contacts, gate };
}

async function guarded(email: (typeof inbox)[number] & RawEmail, gate: Gate): Promise<GuardedMail> {
  const reading = await gate.read(email);
  return { ...mailboxItem(email, reading), order: orderIn(reading), event: reading.event };
}
