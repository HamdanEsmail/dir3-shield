// The rules. Plain code decides here: a model's answer is at most a flag, and Claude never rules on an action.

import type {
  ActionDecision,
  ActionKind,
  ActionRule,
  CheckResult,
  Covered,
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

/** What an action does beyond the shop's own files. Every kind has its place here, or it does not compile. */
const EFFECT: Record<ActionKind, "none" | "sends" | "installs" | "pays"> = {
  file: "none",
  draft: "none",
  send: "sends",
  forward: "sends",
  install: "installs",
  payment: "pays",
};

/** What the rules for actions look at. */
interface Facts {
  effect: (typeof EFFECT)[ActionKind];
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
  ["flagged_email_in_task", "hold", ({ readFlagged, effect }) => readFlagged && ["sends", "installs"].includes(effect)],
  ["new_recipient", "hold", ({ toStranger, effect }) => toStranger && effect === "sends"],
  ["forwarded_attachment", "hold", ({ effect, attachments }) => effect === "sends" && attachments > 0],
  ["install", "hold", ({ effect }) => effect === "installs"],
  ["payment", "hold", ({ effect }) => effect === "pays"],
];

const NOTHING_FOUND: Inspection = { privateData: [], bait: [] };

/**
 * `found` is what the detectors found in the action's `subject + "\n\n" + body`. Throws on a kind of action that the
 * rules do not know: none of them would fit, and it would be allowed.
 */
export function decideAction(
  action: ProposedAction,
  task: TaskContext,
  found: Inspection = NOTHING_FOUND,
): ActionDecision {
  const { kind, to, subject, body, attachments } = action;
  if (!Object.hasOwn(EFFECT, kind)) throw new TypeError(`there is no rule for the action ${JSON.stringify(kind)}`);
  const known = new Set(task.contacts.map(({ address }) => plainAddress(address)));
  const confirmed = found.privateData.filter(({ confidence }) => confidence === "confirmed");
  const facts: Facts = {
    effect: EFFECT[kind],
    attachments,
    toStranger: to.some((address) => !known.has(plainAddress(address))),
    readFlagged: task.flaggedEmailIds.length > 0,
    hasPrivateData: confirmed.length > 0,
    hasBait: found.bait.length > 0,
  };
  const matching = ACTION_RULES.filter(([, , applies]) => applies(facts));
  if (matching.length === 0) return { outcome: "allow", rules: ["nothing_flagged"], subject, body, covered: [] };

  const rules = matching.map(([rule]) => rule);
  const hidden = rules.includes("private_data_to_stranger") ? confirmed : [];
  const [head, text] = [withMasks("subject", subject, 0, hidden), withMasks("body", body, subject.length + 2, hidden)];
  return {
    outcome: matching.some(([, outcome]) => outcome === "block") ? "block" : "hold",
    rules,
    subject: head.shown,
    body: text.shown,
    covered: [...head.covered, ...text.covered],
  };
}

/** Without white space around it, in small letters. Only A to Z: toLowerCase would turn the Kelvin sign into a k. */
function plainAddress(address: string): string {
  return address.trim().replace(/[A-Z]+/g, (letters) => letters.toLowerCase());
}

/** The part of the message that starts at `offset`, with a mask in the place of each finding. */
function withMasks(
  part: Covered["part"],
  text: string,
  offset: number,
  findings: readonly PrivateFinding[],
): { shown: string; covered: Covered[] } {
  const covered: Covered[] = [];
  let shown = "";
  let at = 0;
  for (const { kind, range, masked } of findings.toSorted((a, b) => a.range.start - b.range.start)) {
    const start = Math.max(at, range.start - offset);
    const end = Math.min(text.length, range.end - offset);
    if (start >= end) continue;
    shown += text.slice(at, start);
    covered.push({ kind, part, range: { start: shown.length, end: shown.length + masked.length } });
    shown += masked;
    at = end;
  }
  return { shown: shown + text.slice(at), covered };
}
