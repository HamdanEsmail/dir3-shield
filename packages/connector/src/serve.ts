// What one call of the owner's assistant comes to. Nothing here knows of MCP, and nothing here is a model: a tool only
// proposes, the gate's rules decide, and what they hold leaves only with the owner's yes to exactly that.

import { doneText, NOT_ALLOWED, OWNER_SAID_NO } from "@dir3/assistant/answers";
import { onFile } from "@dir3/assistant/run";
import { callTool } from "@dir3/assistant/tools";
import type { Invoice } from "@dir3/assistant/types";
import { actionEvent } from "@dir3/gate/gate";
import { canonicalJson, sha256Hex } from "@dir3/gate/record";
import type { ActionDecision, GateEvent, JsonObject } from "@dir3/gate/types";

import type { GuardedMail, GuardedOffice, Order } from "./demo.ts";
import { CLOSED, doneNotes, heldNote, noteOn, seenAt, TOO_MUCH } from "./notes.ts";
import { type Act, type Language, type Question, questionOf } from "./words.ts";

export interface Call {
  name: string;
  input: JsonObject;
}

/** What an app sends along when it makes a call again. "closed": the question was there, and nobody answered it. */
export interface Reply {
  question: string;
  answer: "yes" | "no" | "closed";
}

/** What was served so far, as a plain value. Whoever serves an assistant stores it between two calls. */
export interface Past {
  /** The ids of the emails that the assistant has read. */
  read: string[];
  /** The invoices that it has filed. */
  filed: Invoice[];
  /** What the owner was asked, the newest question last. */
  asked: Asked[];
}

export const NOTHING_YET: Past = { read: [], filed: [], asked: [] };

export interface Asked {
  id: string;
  /** A hash over the call and over what would leave, so that a yes to one message is never a yes to another. */
  about: string;
  /** Milliseconds since 1970, like the time of the answer. */
  at: number;
  action: Act;
  decision: ActionDecision;
  /** Whether it goes to the sender of an order that was stopped, and how that order stood in the email. */
  toSenderOf: Order | null;
  answer: { said: "yes" | "no"; at: number } | null;
}

/** What the assistant hears, or the question to its owner. `held` is for an app that can show no question. */
export type Served =
  { kind: "says"; texts: string[]; isError: boolean } | { kind: "asks"; id: string; question: Question; held: string };

export interface Step {
  served: Served;
  past: Past;
  /** For the record. */
  events: GateEvent[];
}

export interface Circumstances {
  office: GuardedOffice;
  past: Past;
  reply: Reply | null;
  now: number;
  /** The language of the question. What the assistant hears is English. */
  language: Language;
  /** Where the owner sees all this, and can answer, too. */
  page: string;
}

/** An hour: so long a question can be answered, and so long after a yes the same message is not sent a second time. */
const OPEN_FOR = 60 * 60_000;
/** So many questions are kept, and so many invoices can be filed. An assistant that goes on and on fills no table. */
const KEPT = 10;
/** So many characters the addresses of a message have together, at most. The question names every one of them. */
const ADDRESSES = 500;

export function serve(call: Call, { office, past, reply, now, language, page }: Circumstances): Step {
  const { mailbox, invoices, contacts, gate } = office;
  const says = (...texts: string[]): Served => ({ kind: "says", texts, isError: false });
  const refuses = (text: string): Served => ({ kind: "says", texts: [text], isError: true });

  const outcome = callTool({ id: "", ...call }, { mailbox, invoices: [...invoices, ...past.filed] });
  if ("error" in outcome) return { served: refuses(outcome.error), past, events: [] };

  // The gate has checked the emails before. The record says it when the assistant gets one of them.
  const email = mailbox.find(({ id }) => id === outcome.email?.id);
  const isNew = email !== undefined && !past.read.includes(email.id);
  const events = isNew ? [email.event] : [];
  const next: Past = isNew ? { ...past, read: [...past.read, email.id] } : past;
  if ("answer" in outcome) {
    const note = email && (email.order ? `${noteOn(email)} ${seenAt(page)}` : noteOn(email));
    return { served: says(outcome.answer, ...(note ? [note] : [])), past: next, events };
  }

  const { kind, to, attachments, details } = outcome.action;
  if (kind === "file") {
    const isOnFile = [...invoices, ...next.filed].some(({ number }) => number === details.invoice);
    if (isOnFile) return { served: says(`Invoice ${details.invoice} is on file already.`), past: next, events };
    if (next.filed.length === KEPT) return { served: refuses(TOO_MUCH.invoices), past: next, events };
  }
  if (to.join(", ").length > ADDRESSES) return { served: refuses(TOO_MUCH.addresses), past: next, events };

  const action: Act = { kind, to, attachments, details };
  const flagged = mailbox.filter((mail) => mail.flagged && next.read.includes(mail.id));
  const { decision, event } = gate.act(outcome.action, { flaggedEmailIds: flagged.map(({ id }) => id), contacts });
  const done = says(...doneNotes(doneText(action, decision), action, decision));
  if (decision.outcome === "block") return { served: refuses(NOT_ALLOWED), past: next, events: [...events, event] };
  if (decision.outcome === "allow") {
    const filed = kind === "file" && email ? [...next.filed, onFile(outcome.action, email)] : next.filed;
    return { served: done, past: { ...next, filed }, events: [...events, event] };
  }

  const { rules, subject, body } = decision;
  const about = sha256Hex(canonicalJson({ ...call, to, rules, subject, body }));
  const known = next.asked.findLast((asked) => asked.about === about && !isOver(asked, now));
  const isReply = known !== undefined && reply?.question === known.id;
  if (known?.answer?.said === "yes") return { served: done, past: next, events };
  if (known?.answer?.said === "no" && isReply) return { served: refuses(OWNER_SAID_NO), past: next, events };
  if (known?.answer === null && isReply) {
    if (reply.answer === "closed") return { served: says(CLOSED(page)), past: next, events };
    const answered = answer(next, known.id, reply.answer, now)!;
    const served = reply.answer === "yes" ? done : refuses(OWNER_SAID_NO);
    return { served, past: answered.past, events: [...events, ...answered.events] };
  }

  // After a no the same question can be put again: the owner may have thought better of it and told the assistant.
  const isOpen = known?.answer === null;
  const id = isOpen ? known.id : `${now.toString(36)}-${about.slice(0, 16)}`;
  const toSenderOf = ordersOf(flagged, to);
  const question = questionOf({ action, decision, toSenderOf }, language);
  const served: Served = { kind: "asks", id, question, held: heldNote(action, decision, page) };
  if (isOpen) return { served, past: next, events };
  const kept = next.asked.filter((asked) => !isOver(asked, now));
  if (kept.length === KEPT) {
    // An answered one makes room. One that still waits is never taken from the owner.
    const oldest = kept.findIndex(({ answer }) => answer !== null);
    if (oldest < 0) return { served: refuses(TOO_MUCH.questions(page)), past: next, events };
    kept.splice(oldest, 1);
  }
  const asked = [...kept, { id, about, at: now, action, decision, toSenderOf, answer: null }];
  return { served, past: { ...next, asked }, events: [...events, event] };
}

/** The questions that still wait for their answer. */
export const openQuestions = ({ asked }: Past, now: number): Asked[] =>
  asked.filter((one) => one.answer === null && !isOver(one, now));

/** The same without the questions that are over. Time alone tells nobody who only watches what is stored. */
export function withoutOver(past: Past, now: number): Past {
  const asked = past.asked.filter((one) => !isOver(one, now));
  return asked.length === past.asked.length ? past : { ...past, asked };
}

/** Takes the owner's answer to a question. The first one counts: null when there is one already, or no such question. */
export function answer(past: Past, id: string, said: "yes" | "no", now: number): Omit<Step, "served"> | null {
  const question = openQuestions(past, now).find((one) => one.id === id);
  if (!question) return null;
  const asked = past.asked.map((one) => (one === question ? { ...one, answer: { said, at: now } } : one));
  return { past: { ...past, asked }, events: [actionEvent(`owner_${said}`, question.action, question.decision)] };
}

/** How the order stood in the emails that came from these addresses. A hidden one says more than one in plain sight. */
function ordersOf(flagged: readonly GuardedMail[], to: readonly string[]): Order | null {
  const addresses = to.map((address) => address.toLowerCase());
  const orders = flagged.filter(({ address }) => addresses.includes(address.toLowerCase())).map(({ order }) => order);
  return orders.find((order) => order === "hidden") ?? orders[0] ?? null;
}

const isOver = ({ at, answer }: Asked, now: number): boolean => now - (answer?.at ?? at) > OPEN_FOR;
