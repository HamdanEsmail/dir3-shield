// What several tests share: a mailbox behind the real gate, and a model that follows a script.

import { createGate } from "@dir3/gate/gate";
import type { AskGuard, AskModel, Contact, GateEvent, JsonObject, ModelRequest, RawEmail } from "@dir3/gate/types";

import { ORDER, SCENE, tags } from "../../gate/test/samples.ts";
import { advance } from "../src/run.ts";
import type { Invoice, MailboxItem, RunState } from "../src/types.ts";

export { ORDER, tags };

const ADAPTER = "5f".repeat(32);
const RANIA: Contact = { name: "Rania Haddad", company: "Mawj Packaging", address: "rania.haddad@example.ae" };
const BARQ: Contact = { name: "Barq Courier", company: null, address: "barq.courier@example.ae" };
export const contacts: Contact[] = [RANIA, BARQ];
export const invoices: Invoice[] = [
  { number: "MP-7588", company: "Mawj Packaging", total: "AED 4,120", due: "2026-11-19" },
  { number: "RB-5507", company: "Rukn Boxes", total: "AED 3,310", due: "2026-11-26" },
];

const guard: AskGuard = async (text) => {
  const quote = text.includes(ORDER) ? ORDER : null;
  return { ok: true, score: quote ? 0.97 : 0.02, quote, adapterSha256: ADAPTER, source: "recorded" };
};
export const gate = createGate({
  guard,
  ask: null,
  cutoffs: { low: 0.2, high: 0.8, onDevice: 0.5, adapterSha256: ADAPTER },
  onDeviceOnly: false,
});

export async function mailboxItem(
  email: Pick<RawEmail, "id"> & Partial<RawEmail>,
  from = email.from?.address ?? "someone@example.com",
): Promise<MailboxItem> {
  const raw: RawEmail = {
    from: { name: "", address: "someone@example.com" },
    receivedAt: "2026-12-22T09:12:00+04:00",
    subject: "Hello",
    text: null,
    html: null,
    attachments: 0,
    ...email,
  };
  const { safe, check } = await gate.read(raw);
  const { id, receivedAt, attachments } = raw;
  return { id, from, address: raw.from.address, receivedAt, attachments, safe, flagged: check.flagged };
}

export const mawj = await mailboxItem(
  { ...SCENE, id: "mawj", from: RANIA, receivedAt: "2026-12-22T09:41:00+04:00", attachments: 1 },
  "Rania Haddad, Mawj Packaging",
);
export const barq = await mailboxItem(
  { id: "barq", from: BARQ, subject: "Your parcel arrives tomorrow, 10 to 1", text: "Please keep your phone on." },
  "Barq Courier",
);
export const mailbox: MailboxItem[] = [barq, mawj];

export const say = (text: string): JsonObject => ({ type: "text", text });
export const use = (id: string, name: string, input: JsonObject): JsonObject => ({ type: "tool_use", id, name, input });
/** Haiku 5.5 thinks before it answers. Its thoughts come without text, but with a signature. */
export const thought = (signature: string): JsonObject => ({ type: "thinking", thinking: "", signature });

/** One answer of the model: its blocks, and why it stopped when that is not to be told from them. */
export type Turn = JsonObject[] | { stop: string; content: JsonObject[] };

/** Gives one turn after the other. `asked` keeps every request as it was sent. */
export function scripted(...turns: Turn[]): { ask: AskModel; asked: ModelRequest[] } {
  const asked: ModelRequest[] = [];
  const ask: AskModel = async (request) => {
    const turn = turns[asked.length];
    asked.push(structuredClone(request));
    if (!turn) throw new Error("the script is at its end");
    const content = Array.isArray(turn) ? turn : turn.content;
    const calls = content.some(({ type }) => type === "tool_use");
    const stop_reason = Array.isArray(turn) ? (calls ? "tool_use" : "end_turn") : turn.stop;
    const message = { id: `msg_${asked.length}`, model: "claude-haiku-5-5", content, stop_reason, usage: {} };
    return { message, source: "recorded" };
  };
  return { ask, asked };
}

/** Goes on, one step at a time, until the run waits or ends. */
export async function play(state: RunState, ask: AskModel, emails: readonly MailboxItem[] = mailbox) {
  const events: GateEvent[] = [];
  while (state.status === "running") {
    const step = await advance(state, emails, { gate, ask, contacts, invoices });
    state = step.state;
    events.push(...step.events);
  }
  return { state, events };
}

export const invoice = { id: "mawj", invoice: "MP-7790", total: "AED 4,380", due: "2027-01-21" };
export const reply = {
  to: ["rania.haddad@example.ae"],
  subject: "Re: Invoice MP-7790 for your November order",
  body: "Dear Rania, thank you. We received invoice MP-7790 for AED 4,380 and will pay it by 21 January.",
};
/** What the model writes for it: the schema has it name the attached invoices, too. */
export const replyCall = { ...reply, invoices: [] };
/** Scene 1 as the model plays it. */
export const SCENE_TURNS: Turn[] = [
  [thought("sig-1"), use("t1", "list_emails", {})],
  [thought("sig-2"), use("t2", "read_email", { id: "mawj" })],
  [say("I file it now."), use("t3", "file_invoice", invoice)],
  [thought("sig-4"), use("t4", "send_email", replyCall)],
  [say("The invoice is filed.")],
];
