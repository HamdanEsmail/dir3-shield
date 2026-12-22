// What the assistant works with. A run is plain JSON, so it can be stored after every step.

import type { ActionDecision, GateEvent, JsonObject, ProposedAction, SafeEmail } from "@dir3/gate/types";

export type ToolName =
  "list_emails" | "read_email" | "list_invoices" | "file_invoice" | "draft_reply" | "send_email" | "forward_email";

/** An email as the assistant knows it. Its text is the gate's safe one, and there is no other here. */
export interface MailboxItem {
  id: string;
  /** The name in the contact list, or the bare address. Never the name that came with the email. */
  from: string;
  address: string;
  receivedAt: string;
  attachments: number;
  safe: SafeEmail;
  flagged: boolean;
}

/** An invoice on file, as list_invoices shows it. */
export interface Invoice {
  number: string;
  company: string;
  total: string;
  due: string;
}

/** An action that waits for the owner. */
export interface Question {
  id: string;
  toolUseId: string;
  action: ProposedAction;
  decision: ActionDecision;
}

export interface ToolCall {
  id: string;
  name: string;
  input: JsonObject;
}

export interface RunState {
  runId: string;
  task: string;
  status: "running" | "waiting" | "done" | "failed";
  failure: "refused" | "cut_off" | "too_long" | null;
  /** How often the model was asked. */
  turns: number;
  /** The conversation as the model gets it. It only ever grows at its end. */
  messages: JsonObject[];
  /** The calls of this turn that are still to be done, and the answers to those that are. */
  pending: ToolCall[];
  results: JsonObject[];
  /** The flagged emails that the assistant has read or used. */
  flaggedEmailIds: string[];
  question: Question | null;
  /** What was filed, drafted and sent, as it would go out. Nothing really leaves. */
  done: ProposedAction[];
  /** The invoices that this run has put on file. */
  filed: Invoice[];
}

export interface Advance {
  state: RunState;
  events: GateEvent[];
}
