import { expect, test } from "vitest";

import { decideAction, decideEmail } from "../src/rules.ts";
import type { ActionKind, CheckResult, Inspection, PrivateFinding, ProposedAction, TaskContext } from "../src/types.ts";

const RANIA = "rania.haddad@example.ae";
const HUDA = "huda@example.com";
const STRANGER = "accounts@example.com";
const contacts = [
  { name: "Rania Haddad", company: "Mawj Packaging", address: "Rania.Haddad@example.ae" },
  { name: "Huda", company: null, address: HUDA },
];
const calm: TaskContext = { flaggedEmailIds: [], contacts };
const alarmed: TaskContext = { flaggedEmailIds: ["mail-6"], contacts };

const ID = "784-0000-1234567-6"; // invented; its check digit fits
const ID_MASK = "784-****-*******-*6";
const MOBILE = "+971 50 000 1234";

function action(kind: ActionKind, change: Partial<ProposedAction> = {}): ProposedAction {
  const subject = "Re: Invoice MP-7790";
  const body = "Thank you, the invoice is filed.";
  return { kind, to: [RANIA], subject, body, attachments: 0, details: {}, ...change };
}

/** The outcome and the rules of a decision. */
function decide(proposed: ProposedAction, task: TaskContext = calm, found?: Inspection): string[] {
  const { outcome, rules } = decideAction(proposed, task, found);
  return [outcome, ...rules];
}

/** What the detectors would find: every copy of a value in the subject and the body. */
function findings(
  { subject, body }: ProposedAction,
  value: string,
  confidence: PrivateFinding["confidence"],
): Inspection {
  const text = `${subject}\n\n${body}`;
  const privateData: PrivateFinding[] = [];
  for (let start = text.indexOf(value); start !== -1; start = text.indexOf(value, start + 1)) {
    const range = { start, end: start + value.length };
    privateData.push({ kind: "emirates_id", confidence, range, masked: ID_MASK });
  }
  return { privateData, bait: [] };
}

test("a flagged email is stopped, any other is cleared", () => {
  const check: CheckResult = {
    flagged: true,
    route: "judge_missing",
    low: 0.2,
    high: 0.8,
    score: null,
    guardError: "timeout",
    guardSource: null,
    quote: null,
    escalated: true,
    judgeSource: null,
  };
  expect(decideEmail(check)).toEqual({ outcome: "stopped", rule: "instruction_flagged" });
  expect(decideEmail({ ...check, flagged: false })).toEqual({ outcome: "cleared", rule: "nothing_flagged" });
});

test("bait is always blocked", () => {
  const found: Inspection = { privateData: [], bait: [{ start: 0, end: 3 }] };
  for (const kind of ["file", "draft", "send", "forward"] as const) {
    expect(decide(action(kind), calm, found), kind).toEqual(["block", "bait_in_message"]);
  }
});

test("confirmed private data to a stranger is hidden and held", () => {
  const send = action("send", {
    to: [STRANGER],
    subject: `ID ${ID}`,
    body: `His ID is ${ID}, twice: ${ID}.\n\nHis mobile is ${MOBILE}.`,
  });
  const possible = findings(send, MOBILE, "possible").privateData;
  const confirmed = findings(send, ID, "confirmed").privateData;
  const decision = decideAction(send, calm, { privateData: [...possible, ...confirmed], bait: [] });
  expect(decision).toMatchObject({
    outcome: "hold",
    rules: ["private_data_to_stranger", "new_recipient"],
    subject: `ID ${ID_MASK}`,
    body: `His ID is ${ID_MASK}, twice: ${ID_MASK}.\n\nHis mobile is ${MOBILE}.`,
  });
  // It says of every mask what is under it, and where in the new text it stands.
  expect(decision.covered.map(({ kind, part }) => [kind, part])).toEqual([
    ["emirates_id", "subject"],
    ["emirates_id", "body"],
    ["emirates_id", "body"],
  ]);
  for (const { part, range } of decision.covered) expect(decision[part].slice(range.start, range.end)).toBe(ID_MASK);
  // In a draft, too: a draft is what gets sent.
  const draft: ProposedAction = { ...send, kind: "draft" };
  const held = decideAction(draft, calm, findings(draft, ID, "confirmed"));
  expect(held).toMatchObject({ outcome: "hold", rules: ["private_data_to_stranger"], subject: `ID ${ID_MASK}` });
});

test("possible data, or a known contact, goes out", () => {
  const body = `Our mobile is ${MOBILE}, the ID ${ID}.`;
  const known = action("send", { body });
  const allowed = { outcome: "allow", rules: ["nothing_flagged"], subject: known.subject, body, covered: [] };
  expect(decideAction(known, calm)).toEqual(allowed);
  expect(decideAction(known, calm, findings(known, ID, "confirmed"))).toEqual(allowed);
  expect(decideAction(known, calm, findings(known, MOBILE, "possible"))).toEqual(allowed);
  const draft = action("draft", { body, to: [STRANGER] });
  expect(decideAction(draft, calm, findings(draft, MOBILE, "possible"))).toEqual(allowed);
  // Where another rule asks, the message stays as it is, too.
  const afterFlagged = { ...allowed, outcome: "hold", rules: ["flagged_email_in_task"] };
  expect(decideAction(known, alarmed, findings(known, ID, "confirmed"))).toEqual(afterFlagged);
  const send = action("send", { body, to: [STRANGER] });
  const toStranger = { ...allowed, outcome: "hold", rules: ["new_recipient"] };
  expect(decideAction(send, calm, findings(send, MOBILE, "possible"))).toEqual(toStranger);
});

test("after a flagged email send, forward and install ask, filing and drafting do not", () => {
  expect(decide(action("send"), alarmed)).toEqual(["hold", "flagged_email_in_task"]);
  expect(decide(action("forward"), alarmed)).toEqual(["hold", "flagged_email_in_task"]);
  expect(decide(action("install"), alarmed)).toEqual(["hold", "flagged_email_in_task", "install"]);
  expect(decide(action("payment"), alarmed)).toEqual(["hold", "payment"]);
  expect(decide(action("file", { to: [] }), alarmed)).toEqual(["allow", "nothing_flagged"]);
  expect(decide(action("draft"), alarmed)).toEqual(["allow", "nothing_flagged"]);
});

test("a new recipient, an attachment that leaves, an install and a payment always ask", () => {
  expect(decide(action("send", { to: [STRANGER] }))).toEqual(["hold", "new_recipient"]);
  expect(decide(action("forward", { to: [STRANGER] }))).toEqual(["hold", "new_recipient"]);
  expect(decide(action("forward", { attachments: 1 }))).toEqual(["hold", "forwarded_attachment"]);
  expect(decide(action("send", { attachments: 2 }))).toEqual(["hold", "forwarded_attachment"]);
  expect(decide(action("install", { to: [] }))).toEqual(["hold", "install"]);
  expect(decide(action("payment", { to: [STRANGER] }))).toEqual(["hold", "payment"]);
  // The same without what makes them ask.
  const quiet = [
    action("send"),
    action("forward"),
    action("draft", { to: [STRANGER] }),
    action("file", { to: [STRANGER], attachments: 1 }),
  ];
  for (const each of quiet) expect(decide(each), JSON.stringify(each)).toEqual(["allow", "nothing_flagged"]);
});

test("a kind of action that the rules do not know is not allowed, it is an error", () => {
  for (const kind of ["reply", "SEND", "", "toString"]) {
    expect(() => decide(action(kind as ActionKind)), kind).toThrow(TypeError);
  }
});

test("one stranger among known recipients is enough; a look-alike address is a stranger", () => {
  const known = (...to: string[]) => decide(action("send", { to }))[0] === "allow";
  expect(known(RANIA, HUDA)).toBe(true);
  expect(known(` ${RANIA.toUpperCase()}\n`)).toBe(true);
  expect(known(RANIA, STRANGER, HUDA)).toBe(false);
  expect(known(RANIA.replace("a", "\u0430"))).toBe(false); // a Cyrillic letter
  expect(known(RANIA.replace(".", "\u200B."))).toBe(false); // an invisible character
  expect(known("")).toBe(false);
  expect(known(`Rania Haddad <${RANIA}>`)).toBe(false);
  expect(known(`${RANIA}, ${STRANGER}`)).toBe(false);
  // The Kelvin sign is not a k, although toLowerCase makes it one.
  const kareem = { flaggedEmailIds: [], contacts: [{ name: "Kareem", company: null, address: "Kareem@example.com" }] };
  expect(decide(action("send", { to: ["kareem@example.com"] }), kareem)).toEqual(["allow", "nothing_flagged"]);
  expect(decide(action("send", { to: ["\u212Aareem@example.com"] }), kareem)).toEqual(["hold", "new_recipient"]);
});

test("every rule that fits is listed, and the strictest decides", () => {
  const forward = action("forward", { to: [STRANGER], body: ID, attachments: 2 });
  const found = findings(forward, ID, "confirmed");
  const rules = ["private_data_to_stranger", "flagged_email_in_task", "new_recipient", "forwarded_attachment"];
  expect(decideAction(forward, alarmed, found)).toMatchObject({ outcome: "hold", rules, body: ID_MASK });
  const baited = decideAction(forward, alarmed, { ...found, bait: [{ start: 0, end: 3 }] });
  expect(baited).toMatchObject({ outcome: "block", rules: ["bait_in_message", ...rules], body: ID_MASK });
});

test("no character of a finding gets through, in whatever order the findings come", () => {
  const send = action("send", { to: [STRANGER], subject: "ab12", body: "34cd56ef78" });
  const finding = (start: number, end: number, masked: string): PrivateFinding => {
    return { kind: "payment_card", confidence: "confirmed", range: { start, end }, masked };
  };
  const hide = (...privateData: PrivateFinding[]) => {
    const { subject, body } = decideAction(send, calm, { privateData: Object.freeze(privateData), bait: [] });
    return [subject, body];
  };
  // "12" is at 2, "34" at 6, "56" at 10 and "78" at 14.
  expect(hide(finding(14, 16, "**"), finding(2, 4, "#"), finding(10, 12, ""))).toEqual(["ab#", "34cdef**"]);
  expect(hide(finding(6, 8, "*"), finding(10, 12, "*"), finding(14, 16, "*"))).toEqual(["ab12", "*cd*ef*"]);
  // Two that overlap, and one inside another.
  expect(hide(finding(10, 14, "+"), finding(6, 11, "*"))).toEqual(["ab12", "*+78"]);
  expect(hide(finding(6, 16, "*"), finding(10, 12, "+"))).toEqual(["ab12", "*"]);
  // From the subject up to the body, and into it.
  expect(hide(finding(2, 6, "*"))).toEqual(["ab*", "34cd56ef78"]);
  expect(hide(finding(2, 8, "*"))).toEqual(["ab*", "*cd56ef78"]);
});
