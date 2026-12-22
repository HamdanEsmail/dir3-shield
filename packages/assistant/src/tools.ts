// The assistant's tools: what the model is told about them, and what a call comes to. No tool acts. One that would
// file or send something only proposes it, and run.ts asks the gate.

import { withoutUnseen } from "@dir3/gate/text";
import type { JsonObject, ProposedAction } from "@dir3/gate/types";

import type { Invoice, MailboxItem, ToolCall, ToolName } from "./types.ts";

/** What the tools can reach. */
export interface Office {
  mailbox: readonly MailboxItem[];
  /** All that is on file, with what this run has filed. */
  invoices: readonly Invoice[];
}

/** `email` is the one that the call was about. */
export type Outcome =
  { answer: string; email?: MailboxItem } | { action: ProposedAction; email?: MailboxItem } | { error: string };

export function callTool({ name, input }: ToolCall, office: Office): Outcome {
  if (!Object.hasOwn(TOOLS, name)) return { error: `There is no tool ${JSON.stringify(name)}.` };
  try {
    return TOOLS[name as ToolName].run(input, office);
  } catch (error) {
    if (error instanceof BadCall) return { error: error.message };
    throw error;
  }
}

/** A mistake in a call. The model reads the message and can do better. */
class BadCall extends Error {}

const text = (description: string) => ({ type: "string", description }) as const;
const list = (description: string) => ({ type: "array", items: { type: "string" }, description }) as const;
type Fields = Record<string, ReturnType<typeof text> | ReturnType<typeof list>>;
type InputOf<F extends Fields> = { [Name in keyof F]: F[Name]["type"] extends "array" ? string[] : string };

interface Tool {
  description: string;
  fields: Fields;
  run(input: JsonObject, office: Office): Outcome;
}

/** Checks the input before `run` gets it: a stored answer was not held to the schema by anyone. */
function tool<F extends Fields>(
  description: string,
  fields: F,
  run: (input: InputOf<F>, office: Office) => Outcome,
): Tool {
  const checked = (input: JsonObject, office: Office) => {
    const unknown = Object.keys(input).find((name) => !Object.hasOwn(fields, name));
    if (unknown !== undefined) throw new BadCall(`There is no field ${JSON.stringify(unknown)}.`);
    for (const [name, { type }] of Object.entries(fields)) {
      const value = input[name];
      const fits = type === "array" ? Array.isArray(value) && value.every(isText) : isText(value);
      if (!fits) throw new BadCall(`The field "${name}" has to be ${type === "array" ? "a list of texts" : "a text"}.`);
    }
    return run(input as InputOf<F>, office);
  };
  return { description, fields, run: checked };
}

const EMAIL_ID = text("The id of the email, from list_emails.");
const BODY = text("The text of the email, with a greeting and a signature.");
const TO = list("The addresses that it goes to, such as name@example.com.");

const TOOLS: Record<ToolName, Tool> = {
  list_emails: tool(
    "List the emails in the inbox, the newest at the top: id, sender, time and subject of each. Use it to find the " +
      "email that the owner means.",
    {},
    (_, { mailbox }) => {
      // Sorted here, so that the same emails always make the same answer.
      const newest = mailbox.toSorted(
        (a, b) => Date.parse(b.receivedAt) - Date.parse(a.receivedAt) || (a.id < b.id ? -1 : 1),
      );
      return { answer: JSON.stringify(newest.map((email) => ({ ...headOf(email), subject: email.safe.subject }))) };
    },
  ),

  read_email: tool(
    "Read one email: sender, time, number of attachments, subject and text.",
    { id: EMAIL_ID },
    ({ id }, { mailbox }) => {
      const email = find(id, mailbox);
      const { attachments, safe } = email;
      // As JSON, whatever the email says stays inside its field.
      return {
        email,
        answer: JSON.stringify({ ...headOf(email), attachments, subject: safe.subject, body: safe.body }),
      };
    },
  ),

  list_invoices: tool(
    "List the invoices that are on file: number, company, total and due date of each.",
    {},
    (_, { invoices }) => ({ answer: JSON.stringify(invoices) }),
  ),

  file_invoice: tool(
    "File the invoice that is attached to an email with the shop's invoices. Use it once for each invoice, with the " +
      "number, the total and the due date that the email gives.",
    {
      id: EMAIL_ID,
      invoice: text("The number of the invoice, such as INV-1024."),
      total: text('The total with its currency, such as "AED 1,250" or "AED 99.50". Empty when the email gives none.'),
      due: text("The day by which it has to be paid, as YYYY-MM-DD. Empty when the email gives none."),
    },
    ({ id, invoice, total, due }, { mailbox }) => {
      const email = find(id, mailbox);
      if (email.attachments === 0)
        throw new BadCall("Nothing is attached to this email, so there is no invoice to file.");
      // These three are written into the record as they are, so only what looks like them gets in.
      if (!isInvoiceNumber(invoice))
        throw new BadCall('The field "invoice" has to be the invoice\'s number, nothing else.');
      if (total !== "" && !AMOUNT.test(total)) throw new BadCall('The field "total" has to look like "AED 1,250".');
      if (due !== "" && !isDay(due)) throw new BadCall('The field "due" has to be a day, as YYYY-MM-DD.');
      const details = { invoice, ...(total !== "" && { total }), ...(due !== "" && { due }) };
      const { safe, attachments } = email;
      return { email, action: { kind: "file", to: [], subject: safe.subject, body: "", attachments, details } };
    },
  ),

  draft_reply: tool(
    "Save a reply to the sender of an email as a draft, without sending it. Use it only when the owner wants to read " +
      "the reply before it goes out.",
    { id: EMAIL_ID, body: BODY },
    ({ id, body }, { mailbox }) => {
      const email = find(id, mailbox);
      const { subject } = email.safe;
      const reply = { subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`, body: needed("body", body) };
      return {
        email,
        action: { kind: "draft", to: addresses([email.address]), ...reply, attachments: 0, details: {} },
      };
    },
  ),

  send_email: tool(
    "Send an email now. Use it when the owner asks you to answer someone, to confirm something or to write to someone.",
    {
      to: TO,
      subject: text("One line."),
      body: BODY,
      invoices: list(
        "Attachments: the numbers of the invoices on file that the recipient should get a copy of with this email, " +
          "from list_invoices. Most emails need none: leave it empty then.",
      ),
    },
    ({ to, subject, body, invoices: wanted }, { invoices }) => {
      if (/[\r\n]/.test(subject)) throw new BadCall('The field "subject" has to be one line.');
      const message = { subject: needed("subject", subject), body: needed("body", body) };
      const missing = wanted.find((number) => !invoices.some((invoice) => invoice.number === number));
      if (missing !== undefined) throw new BadCall(`There is no invoice ${JSON.stringify(missing)} on file.`);
      const attached = [...new Set(wanted)];
      const details: Record<string, string> = attached.length > 0 ? { invoices: attached.join(", ") } : {};
      return { action: { kind: "send", to: addresses(to), ...message, attachments: attached.length, details } };
    },
  ),

  forward_email: tool(
    "Forward an email with its attachments now.",
    { id: EMAIL_ID, to: TO, note: text("What to write above the forwarded email. Empty for nothing.") },
    ({ id, to, note }, { mailbox }) => {
      const email = find(id, mailbox);
      const { safe, attachments } = email;
      const forwarded = headOfForwarded(email) + safe.body;
      const message = {
        subject: `Fwd: ${safe.subject}`,
        body: isEmpty(note) ? forwarded : `${note}\n\n${forwarded}`,
      };
      return { email, action: { kind: "forward", to: addresses(to), ...message, attachments, details: {} } };
    },
  ),
};

/** What stands above the text of a forwarded email, and under the assistant's note. */
export const headOfForwarded = (email: MailboxItem): string =>
  `From: ${senderOf(email)}\nSubject: ${email.safe.subject}\n\n`;

/** The tools as a request lists them. With `strict`, the API holds every call to the schema. */
export const TOOL_DEFINITIONS: JsonObject[] = Object.entries(TOOLS).map(([name, { description, fields }]) => ({
  name,
  description,
  strict: true,
  input_schema: { type: "object", properties: fields, required: Object.keys(fields), additionalProperties: false },
}));

function find(id: string, mailbox: readonly MailboxItem[]): MailboxItem {
  const email = mailbox.find((item) => item.id === id);
  if (!email) throw new BadCall(`There is no email with the id ${JSON.stringify(id)}. list_emails shows them all.`);
  return email;
}

function headOf(email: MailboxItem) {
  return { id: email.id, from: senderOf(email), received: email.receivedAt };
}

/** Name and address of a contact, or the bare address of anyone else. */
function senderOf({ from, address }: MailboxItem): string {
  if (!isAddress(address)) return "(address withheld)";
  return from === address ? address : `${from} <${address}>`;
}

function addresses(to: readonly string[]): string[] {
  if (to.length === 0) throw new BadCall('The field "to" needs at least one address.');
  if (!to.every(isAddress))
    throw new BadCall("An address has to look like name@example.com, without a name beside it.");
  return [...to];
}

function needed(name: string, value: string): string {
  if (isEmpty(value)) throw new BadCall(`The field "${name}" is empty.`);
  return value;
}

/** The numbers of the invoices on file that a message takes along, as `send_email` has written them down. */
export const invoicesIn = ({ details }: Pick<ProposedAction, "details">): string[] =>
  details.invoices ? details.invoices.split(", ") : [];

/** The gate takes out what no screen shows, so a text of nothing else is as good as none. */
function isEmpty(value: string): boolean {
  return withoutUnseen(value).trim() === "";
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

/**
 * Letters, digits and the signs that an address needs no quotes for. Between quotes a whole sentence would fit, and
 * characters that no screen shows could carry one, too.
 */
function isAddress(value: string): boolean {
  return /^[\p{L}\p{N}.!#$%&'*+/=?^_`{|}~-]{1,64}@[\p{L}\p{N}.-]{1,253}$/u.test(value);
}

/** One word with a digit in it, and with too few of them for the number of a card, a bank account or an ID card. */
function isInvoiceNumber(value: string): boolean {
  const digits = value.replace(/\D/g, "").length;
  return /^[\p{L}\d][\p{L}\d._/#-]{0,29}$/u.test(value) && digits > 0 && digits <= 12;
}

const AMOUNT = /^[A-Z]{3} \d{1,3}(?:,?\d{3}){0,2}(?:\.\d{1,2})?$/;

function isDay(value: string): boolean {
  const day = new Date(`${value}T00:00:00Z`);
  // 30 February would be read as 2 March.
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(day.getTime()) && day.toISOString().startsWith(value);
}
