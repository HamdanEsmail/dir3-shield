// The owner's mailbox behind the gate. An email is checked before anything of it is shown, also before its subject
// stands in the list, and one that nobody could check is not shown. A reply is saved as a draft. Nothing here can send.

import { NOT_ALLOWED, PRIVATE } from "@dir3/assistant/answers";
import { callTool } from "@dir3/assistant/tools";
import type { MailboxItem } from "@dir3/assistant/types";
import { type Order, orderIn } from "@dir3/connector/demo";
import { cleanEmail } from "@dir3/gate/clean";
import type { Gate } from "@dir3/gate/gate";
import { safeEmail } from "@dir3/gate/passages";
import type { JsonObject, Meaning, Route, SafeEmail } from "@dir3/gate/types";

import { openLetter, sealDraft } from "./letter.ts";
import { type Letter, MailboxError, type WithMailbox } from "./mailbox.ts";
import { covered, noteFor, noteOnAll, WENT_WRONG } from "./notes.ts";

/** What an assistant can do here, of all that it could do in the shop of the scenes. */
export type InboxTool = "list_emails" | "read_email" | "draft_reply";

/** Why an email was not checked, or why nobody can say what the check has found. */
export type Trouble = "no_answer" | "refused" | "too_long" | "unreadable";

/** An email behind the gate. */
export interface CheckedMail extends MailboxItem {
  /** How a command to the assistant stood in it, or null when there was none. */
  order: Order | null;
  trouble: Trouble | null;
  /** What the command says, for the owner. The assistant never hears it. */
  meaning: Meaning | null;
  messageId: string | null;
  isWhole: boolean;
}

export interface InboxOptions {
  withMailbox: WithMailbox;
  gate: Gate;
  /** How many emails a list shows. */
  newest: number;
  /** The owner's address. */
  from: string | undefined;
}

/** What the assistant hears. */
export interface Answer {
  texts: string[];
  isError: boolean;
}

export interface Inbox {
  /** The newest emails, for the owner's own eyes. */
  look(): Promise<CheckedMail[]>;
  /** Never throws. */
  call(name: InboxTool, input: JsonObject): Promise<Answer>;
}

/** So many emails are checked at a time. */
const WIDTH = 5;
/** In UTF-16 units, as the guard reads the text. A check of more would cost Claude's price for a small book. */
const LONGEST_TEXT = 50_000;

const says = (...texts: string[]): Answer => ({ texts, isError: false });
const refuses = (text: string): Answer => ({ texts: [text], isError: true });

export function createInbox({ withMailbox, gate, newest, from }: InboxOptions): Inbox {
  /** What was checked stays checked as long as the program runs: an email in a mailbox never changes. */
  const known = new Map<string, CheckedMail>();

  /** The emails with these ids, or the newest ones. */
  const load = async (ids: readonly string[] | null): Promise<CheckedMail[]> => {
    if (ids?.every((id) => known.has(id))) return ids.map((id) => known.get(id)!);
    return withMailbox(async (mailbox) => {
      const wanted = ids ?? (await mailbox.newest(newest));
      const letters = await mailbox.read(wanted.filter((id) => !known.has(id)));
      const mails = new Map(known);
      await eachOf(letters, WIDTH, async (letter) => {
        const mail = await checked(letter, gate);
        mails.set(mail.id, mail);
        // The next call asks again when there was no answer.
        if (mail.trouble !== "no_answer") known.set(mail.id, mail);
      });
      return wanted.flatMap((id) => mails.get(id) ?? []);
    });
  };

  const serve = async (name: InboxTool, input: JsonObject): Promise<Answer> => {
    const mails = await load(name === "list_emails" ? null : typeof input.id === "string" ? [input.id] : []);
    const outcome = callTool({ id: "", name, input }, { mailbox: mails, invoices: [] });
    if ("error" in outcome) return refuses(outcome.error);
    if ("answer" in outcome) return says(outcome.answer, outcome.email ? noteFor(mails[0]) : noteOnAll(mails));

    // The owner's contacts are not known here, so private data is covered in every draft.
    const { decision } = gate.act(outcome.action, { flaggedEmailIds: [], contacts: [] });
    if (outcome.action.kind !== "draft" || decision.outcome === "block") return refuses(NOT_ALLOWED);
    const { subject, body } = decision;
    const draft = await sealDraft({ from, to: outcome.action.to, subject, body, answers: mails[0].messageId });
    await withMailbox((mailbox) => mailbox.saveDraft(draft));
    return says(covered(decision.covered.map(({ kind }) => PRIVATE[kind])));
  };

  return {
    look: () => load(null),
    call: async (name, input) => {
      try {
        return await serve(name, input);
      } catch (error) {
        return refuses(error instanceof MailboxError ? error.message : WENT_WRONG);
      }
    },
  };
}

const NOTHING_SHOWN: SafeEmail = safeEmail(cleanEmail({ subject: "", text: "", html: null }), true, null);

const TROUBLE: Partial<Record<Route, Trouble>> = {
  unsure_on_device: "no_answer",
  judge_missing: "no_answer",
  judge_invalid: "no_answer",
  judge_refused: "refused",
};

async function checked(letter: Letter, gate: Gate): Promise<CheckedMail> {
  const { id, receivedAt, isWhole } = letter;
  const withheld = { safe: NOTHING_SHOWN, flagged: true, order: null, meaning: null };
  const nobody = { from: "", address: "", attachments: 0, messageId: null };
  try {
    const { from, attachments, messageId, ...email } = await openLetter(letter);
    const mail = { id, receivedAt, isWhole, from: from.address, address: from.address, attachments, messageId };
    if (cleanEmail(email).guardText.length > LONGEST_TEXT) return { ...mail, ...withheld, trouble: "too_long" };

    const reading = await gate.read({ ...email, from, attachments });
    const { safe, check, meaning } = reading;
    const trouble = TROUBLE[check.route] ?? null;
    if (trouble) return { ...mail, ...withheld, trouble };
    return { ...mail, safe, flagged: check.flagged, order: orderIn(reading), meaning, trouble };
  } catch {
    return { id, receivedAt, isWhole, ...nobody, ...withheld, trouble: "unreadable" };
  }
}

/** Does the work on every item, on so many at a time. */
async function eachOf<T>(items: readonly T[], width: number, work: (item: T) => Promise<void>): Promise<void> {
  const queue = items.values();
  const worker = async () => {
    for (const item of queue) await work(item);
  };
  await Promise.all(Array.from({ length: width }, worker));
}
