import { appendEntry } from "@dir3/gate/record";
import type { GateEvent, RecordEntry } from "@dir3/gate/types";
import { expect, test } from "vitest";
import { stringsFor } from "@/strings";
import { rowsOf } from "./link";
import type { HeldView } from "./types";

const en = stringsFor("en");
const names = {
  emails: { mawj: { en: "New invoice for December", ar: "فاتورة جديدة لشهر ديسمبر" } },
  contacts: { "rania.haddad@example.ae": "Rania Haddad" },
};

function record(...events: GateEvent[]): RecordEntry[] {
  const entries: RecordEntry[] = [];
  for (const [i, event] of events.entries()) {
    entries.push(appendEntry(entries.at(-1) ?? null, event, `2026-12-22T09:41:0${i}.000Z`));
  }
  return entries;
}
const stopped: GateEvent = { kind: "email_stopped", data: { email: "mawj", hidden: true, placed: true } };
const about = (kind: GateEvent["kind"], text: string, to = "rania.haddad@example.ae"): GateEvent => ({
  kind,
  data: { action: "send", to: [to], rules: ["new_recipient"], text_sha256: text, details: {} },
});
const waiting = (entry: number) => [{ entry } as HeldView];

test("the newest step is on top, with its email or its person beside it", () => {
  const steps = record(stopped, about("action_held", "a"));
  const rows = rowsOf({ steps, questions: waiting(2) }, names, "en");
  expect(rows.map(({ entry, did, note, about }) => [entry.n, did, note, about])).toEqual([
    [2, en.entry.action_held.send.did, "Waiting for your answer", "To Rania Haddad"],
    [1, en.entry.email_stopped.did, "Without the hidden command", "New invoice for December"],
  ]);
  expect(rowsOf({ steps, questions: [] }, names, "ar")[1]!.about).toBe("فاتورة جديدة لشهر ديسمبر");
});

test("an answer belongs to its own message, and another question goes on waiting", () => {
  const steps = record(about("action_held", "a"), about("action_held", "b"), about("owner_no", "a"));
  const notes = rowsOf({ steps, questions: waiting(2) }, names, "en").map(({ note }) => note);
  expect(notes).toEqual(["You said no", "Waiting for your answer", en.activity.answered]);
});

test("the same words to another person are another message", () => {
  const steps = record(about("action_held", "a"), about("action_held", "a", "x@example.net"), about("owner_yes", "a"));
  const notes = rowsOf({ steps, questions: waiting(2) }, names, "en").map(({ note }) => note);
  expect(notes).toEqual(["You said yes", "Waiting for your answer", en.activity.answered]);
});

test("a question that is asked again after a no waits again", () => {
  const steps = record(about("action_held", "a"), about("owner_no", "a"), about("action_held", "a"));
  const notes = rowsOf({ steps, questions: waiting(3) }, names, "en").map(({ note }) => note);
  expect(notes).toEqual(["Waiting for your answer", "You said no", en.activity.answered]);
});

test("a question that nobody has answered in time no longer waits", () => {
  const [row] = rowsOf({ steps: record(about("action_held", "a")), questions: [] }, names, "en");
  expect(row!.note).toBe(en.claude.sheet.unanswered);
});

test("an invoice's details are said once", () => {
  const details = { invoice: "MP-7790", total: "AED 4,380", due: "2027-01-21" };
  const [row] = rowsOf(
    { steps: record({ kind: "action_allowed", data: { action: "file", to: [], rules: [], details } }), questions: [] },
    names,
    "en",
  );
  expect(row).toMatchObject({ note: "AED 4,380, due 21 January 2027", about: "" });
});
