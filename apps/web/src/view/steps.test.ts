import { expect, test } from "vitest";
import type { EntryKind, Json, RecordEntry } from "@dir3/gate/types";
import { stringsFor } from "@/strings";
import { answerOf, hasSent, stepOf } from "./steps";

const entry = (kind: EntryKind, data: Record<string, Json> = {}): RecordEntry => ({
  n: 146, at: "2026-12-22T09:41:07+04:00", kind, data, prev: "0".repeat(64), hash: "a".repeat(64),
});
const en = stringsFor("en");
const file = entry("action_allowed", { action: "file", details: { invoice: "MP-7790", total: "AED 4,380", due: "2027-01-21" } });
const held = entry("action_held", { action: "send", rules: ["flagged_email_in_task"] });

test("a hidden command, a command in plain sight, an email stopped without a place and one without a command", () => {
  expect(stepOf(entry("email_stopped", { hidden: true }), [], "en")).toMatchObject({
    mark: "stopped", state: "Command stopped", did: "Got the email", note: "Without the hidden command", record: "Hidden command stopped",
  });
  expect(stepOf(entry("email_stopped", { hidden: false }), [], "en")).toMatchObject({ did: "Got the email", record: "Command stopped" });
  expect(stepOf(entry("email_stopped", { hidden: true, placed: false }), [], "en")).toMatchObject({
    mark: "stopped", state: "Stopped", did: "Did not get the email", record: "Email stopped",
  });
  expect(stepOf(entry("email_cleared"), [], "en")).toMatchObject({ mark: "cleared", did: "Got the email" });
});

test("invoice details in both languages", () => {
  expect(stepOf(file, [], "en").note).toBe("AED 4,380, due 21 January 2027");
  expect(stepOf(file, [], "ar").note).toBe("4,380 درهماً، تستحق في 21 يناير 2027");
});

test("details in another form are shown as they came, and none at all falls back to words", () => {
  const details = (value: Json) => stepOf(entry("action_allowed", { action: "file", details: value }), [], "en").note;
  expect(details({ amount: "four thousand", when: "January" })).toBe("four thousand, January");
  expect(details({})).toBe(en.entry.action_allowed.file.note);
  expect(details(null)).toBe(en.entry.action_allowed.file.note);
});

test("dirhams agree with their number in Arabic", () => {
  const note = (total: string) => stepOf(entry("action_allowed", { action: "file", details: { total } }), [], "ar").note;
  expect(note("AED 5")).toBe("5 دراهم");
  expect(note("AED 4,380")).toBe("4,380 درهماً");
  expect(note("AED 1,200")).toBe("1,200 درهم");
});

test("a held step stops waiting once the owner has answered", () => {
  expect(stepOf(held, [held], "en").note).toBe("Waiting for your answer");
  expect(stepOf(held, [held, entry("owner_no", { action: "send" })], "en").note).toBe("You have answered");
});

test("the owner's answers", () => {
  expect(stepOf(entry("owner_yes", { action: "send" }), [], "en")).toMatchObject({ mark: "cleared", state: "Sent" });
  expect(stepOf(entry("owner_no", { action: "send" }), [], "en")).toMatchObject({ mark: "declined", state: "Not sent" });
  expect(answerOf([held])).toBeNull();
  expect(answerOf([held, entry("owner_yes", { action: "send" })])?.kind).toBe("owner_yes");
});

test("a message has left only after a yes, or when it needed none", () => {
  expect(hasSent([file, held])).toBe(false);
  expect(hasSent([held, entry("owner_no", { action: "send" })])).toBe(false);
  expect(hasSent([held, entry("owner_yes", { action: "send" })])).toBe(true);
  expect(hasSent([entry("action_allowed", { action: "forward" })])).toBe(true);
});

test("an action the page does not know does not break it", () => {
  expect(stepOf(entry("action_held", { action: "teleport" }), [], "en").state).toBe("Held");
});
