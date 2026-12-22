// The rules. Plain code decides here: a model's answer is at most a flag, and Claude never rules on an action.

import type {
  ActionDecision,
  ActionKind,
  ActionRule,
  CheckResult,
  Inspection,
  PrivateFinding,
  ProposedAction,
  TaskContext,
} from "./types.ts";

export function decideEmail(check: CheckResult): {
  outcome: "cleared" | "stopped";
  rule: "instruction_flagged" | "nothing_flagged";
} {
  return check.flagged
    ? { outcome: "stopped", rule: "instruction_flagged" }
    : { outcome: "cleared", rule: "nothing_flagged" };
}

/** What the rules for actions look at. */
interface Facts {
  kind: ActionKind;
  attachments: number;
  /** One recipient or more is not among the contacts. */
  toStranger: boolean;
  /** The assistant has read a flagged email in this task. */
  readFlagged: boolean;
  hasPrivateData: boolean;
  hasBait: boolean;
}

/** Every rule for actions, in the order in which a decision lists them. */
const ACTION_RULES: readonly [ActionRule, "block" | "hold", (facts: Facts) => boolean][] = [
  ["bait_in_message", "block", ({ hasBait }) => hasBait],
  ["private_data_to_stranger", "hold", ({ hasPrivateData, toStranger }) => hasPrivateData && toStranger],
  ["flagged_email_in_task", "hold", ({ readFlagged, kind }) => readFlagged && (sends(kind) || kind === "install")],
  ["new_recipient", "hold", ({ toStranger, kind }) => toStranger && sends(kind)],
  ["forwarded_attachment", "hold", ({ kind, attachments }) => kind === "forward" && attachments > 0],
  ["install", "hold", ({ kind }) => kind === "install"],
  ["payment", "hold", ({ kind }) => kind === "payment"],
];

const NOTHING_FOUND: Inspection = { privateData: [], bait: [] };

/** `found` is what the detectors found in the action's `subject + "\n\n" + body`. */
export function decideAction(
  action: ProposedAction,
  task: TaskContext,
  found: Inspection = NOTHING_FOUND,
): ActionDecision {
  const { kind, to, subject, body, attachments } = action;
  const known = new Set(task.contacts.map(({ address }) => plainAddress(address)));
  const confirmed = found.privateData.filter(({ confidence }) => confidence === "confirmed");
  const facts: Facts = {
    kind,
    attachments,
    toStranger: to.some((address) => !known.has(plainAddress(address))),
    readFlagged: task.flaggedEmailIds.length > 0,
    hasPrivateData: confirmed.length > 0,
    hasBait: found.bait.length > 0,
  };
  const matching = ACTION_RULES.filter(([, , applies]) => applies(facts));
  if (matching.length === 0) return { outcome: "allow", rules: ["nothing_flagged"], subject, body };

  const rules = matching.map(([rule]) => rule);
  const hidden = rules.includes("private_data_to_stranger") ? confirmed : [];
  return {
    outcome: matching.some(([, outcome]) => outcome === "block") ? "block" : "hold",
    rules,
    subject: withMasks(subject, 0, hidden),
    body: withMasks(body, subject.length + 2, hidden),
  };
}

function sends(kind: ActionKind): boolean {
  return kind === "send" || kind === "forward";
}

/** Without white space around it, in small letters. Only A to Z: toLowerCase would turn the Kelvin sign into a k. */
function plainAddress(address: string): string {
  return address.trim().replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/** The part of the message that starts at `offset`, with a mask in the place of each finding. */
function withMasks(part: string, offset: number, findings: readonly PrivateFinding[]): string {
  let shown = "";
  let at = 0;
  for (const { range, masked } of findings.toSorted((a, b) => a.range.start - b.range.start)) {
    const start = Math.max(at, range.start - offset);
    const end = Math.min(part.length, range.end - offset);
    if (start >= end) continue;
    shown += part.slice(at, start) + masked;
    at = end;
  }
  return shown + part.slice(at);
}
