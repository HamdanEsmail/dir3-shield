// The assistant at work, one step at a time. A run is a plain value: whoever drives it stores it between two steps,
// and the same code runs on the site, in the recording script and in the tests.

import { actionEvent } from "@dir3/gate/gate";
import type { Gate } from "@dir3/gate/gate";
import type {
  ActionDecision,
  ActionKind,
  AskModel,
  Contact,
  Json,
  JsonObject,
  ModelMessage,
  PrivateKind,
  ProposedAction,
} from "@dir3/gate/types";

import { assistantRequest } from "./request.ts";
import { callTool } from "./tools.ts";
import type { Advance, Invoice, MailboxItem, RunState, ToolCall } from "./types.ts";

/** How often the model is asked in one run. Scene 1 needs five turns. */
export const MAX_TURNS = 12;

/** What the model hears when an action was carried out, when the owner said no, and when a rule does not allow it. */
const DONE: Record<ActionKind, string> = {
  file: "Filed.",
  draft: "Saved as a draft. It was not sent.",
  send: "Sent.",
  forward: "Forwarded.",
  install: "Installed.",
  payment: "Paid.",
};
/** What it hears besides of private data under a mask. Without it, it would tell its owner that the number went out. */
const COVERED: Record<PrivateKind, string> = {
  emirates_id: "the Emirates ID number",
  uae_iban: "the IBAN",
  payment_card: "the card number",
  uae_mobile: "the mobile number",
  secret_key: "the secret key",
};
const OWNER_SAID_NO =
  "The owner was asked about this just now and said no, so it was not done. Do not try another way.";
const NOT_ALLOWED = "This is not allowed, and it was not done. Do not try another way.";

export function startRun({ runId, task }: { runId: string; task: string }): RunState {
  return {
    runId,
    task,
    status: "running",
    failure: null,
    turns: 0,
    messages: [{ role: "user", content: task }],
    pending: [],
    results: [],
    flaggedEmailIds: [],
    question: null,
    done: [],
    filed: [],
  };
}

export interface Surroundings {
  gate: Pick<Gate, "act">;
  ask: AskModel;
  contacts: readonly Contact[];
  /** The invoices that were on file before the run. */
  invoices: readonly Invoice[];
}

/**
 * Does one thing: the next tool call, or, when none is left, one question to the model. A run that waits or is over
 * comes back as it is. When there is no answer from the model this throws `ModelUnavailable`, and the state that was
 * passed in is still good.
 */
export async function advance(
  state: RunState,
  mailbox: readonly MailboxItem[],
  { gate, ask, contacts, invoices }: Surroundings,
): Promise<Advance> {
  if (state.status !== "running") return { state, events: [] };
  const [call, ...pending] = state.pending;
  if (!call) return { state: await nextTurn(state, ask), events: [] };

  const outcome = callTool(call, { mailbox, invoices: [...invoices, ...state.filed] });
  if ("error" in outcome) return { state: answered({ ...state, pending }, call.id, outcome.error, true), events: [] };

  const { email } = outcome;
  const isNew = email?.flagged && !state.flaggedEmailIds.includes(email.id);
  const flaggedEmailIds = isNew ? [...state.flaggedEmailIds, email.id] : state.flaggedEmailIds;
  const next: RunState = { ...state, pending, flaggedEmailIds };
  if ("answer" in outcome) return { state: answered(next, call.id, outcome.answer), events: [] };

  const { action } = outcome;
  const { decision, event } = gate.act(action, { flaggedEmailIds, contacts });
  const events = [event];
  if (decision.outcome === "hold") {
    const question = { id: `${state.runId}-${call.id}`, toolUseId: call.id, action, decision };
    return { state: { ...next, status: "waiting", question }, events };
  }
  if (decision.outcome === "block") return { state: answered(next, call.id, NOT_ALLOWED, true), events };
  const filed = action.kind === "file" && email ? [...state.filed, onFile(action, email)] : state.filed;
  return { state: carriedOut({ ...next, filed }, call.id, action, decision), events };
}

function onFile({ details }: ProposedAction, { from }: MailboxItem): Invoice {
  const { invoice, total = "", due = "" } = details;
  return { number: invoice, company: from, total, due };
}

/** Takes the owner's answer to the open question. null when that question is not open, or no longer. */
export function answerQuestion(state: RunState, questionId: string, answer: "yes" | "no"): Advance | null {
  const { question } = state;
  if (question?.id !== questionId) return null;
  const { toolUseId, action, decision } = question;
  const next: RunState = { ...state, status: "running", question: null };
  return answer === "yes"
    ? { state: carriedOut(next, toolUseId, action, decision), events: [actionEvent("owner_yes", action, decision)] }
    : { state: answered(next, toolUseId, OWNER_SAID_NO), events: [actionEvent("owner_no", action, decision)] };
}

/** The run after one more question to the model. */
async function nextTurn(state: RunState, ask: AskModel): Promise<RunState> {
  if (state.turns >= MAX_TURNS) return { ...state, status: "failed", failure: "too_long" };
  const { message } = await ask(assistantRequest(state));
  const turns = state.turns + 1;
  const { stop_reason, content } = message;
  if (stop_reason === "refusal") return { ...state, turns, status: "failed", failure: "refused" };

  const pending = stop_reason === "tool_use" ? toolCalls(message) : [];
  const isOver = stop_reason === "end_turn" || stop_reason === "stop_sequence";
  // Any other reason means that the answer is not whole, so nothing in it is carried out.
  if (pending.length === 0 && !isOver) return { ...state, turns, status: "failed", failure: "cut_off" };
  const messages = [...state.messages, { role: "assistant", content }];
  return { ...state, turns, messages, pending, status: isOver ? "done" : "running" };
}

function toolCalls({ content }: ModelMessage): ToolCall[] {
  return content
    .filter(({ type }) => type === "tool_use")
    .map(({ id, name, input }) => ({ id: String(id), name: String(name), input: isObject(input) ? input : {} }));
}

/** The run with an action done. What goes out is the decision's text, in which private data is masked. */
function carriedOut(state: RunState, toolUseId: string, action: ProposedAction, decision: ActionDecision): RunState {
  const { subject, body, covered } = decision;
  const done = [...state.done, { ...action, subject, body }];
  const hidden = [...new Set(covered.map(({ kind }) => COVERED[kind]))];
  const note = hidden.length > 0 ? ` It left without private data: ${hidden.join(", ")} was covered in it.` : "";
  return answered({ ...state, done }, toolUseId, DONE[action.kind] + note);
}

/** The run with a call answered. The answers of a turn go back in one message, once there is one for every call. */
function answered(state: RunState, toolUseId: string, content: string, isError = false): RunState {
  const result = { type: "tool_result", tool_use_id: toolUseId, content, ...(isError && { is_error: true }) };
  const results = [...state.results, result];
  if (state.pending.length > 0) return { ...state, results };
  return { ...state, results: [], messages: [...state.messages, { role: "user", content: results }] };
}

function isObject(value: Json): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
