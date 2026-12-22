// The mailbox that the connector opens: the invented emails of Anbar Gifts, as the gate has read them. What the guard
// and Claude said about them is stored, so nothing is asked and nothing is paid for.

import type { Office } from "@dir3/assistant/tools";
import type { MailboxItem } from "@dir3/assistant/types";
import { createGate, type Gate } from "@dir3/gate/gate";
import { recordedAnswers, recordedGuard } from "@dir3/gate/model";
import { inspect } from "@dir3/gate/private-data";
import type { Contact, GateEvent, RawEmail } from "@dir3/gate/types";
import { answers, contacts, cutoffs, inbox, invoices, mailboxItem, scene1, scores } from "@dir3/scenes";

/** An email behind the gate, how the order in it was hidden from its reader, if there was one, and what the record says. */
export interface GuardedMail extends MailboxItem {
  order: "hidden" | "visible" | null;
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
  const { check, event } = reading;
  const order = !check.flagged ? null : event.data.hidden === true ? "hidden" : "visible";
  return { ...mailboxItem(email, reading), order, event };
}
