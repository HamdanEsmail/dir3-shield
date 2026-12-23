import { expect, test } from "vitest";
import { appendEntry } from "@dir3/gate/record";
import type { EntryKind, JsonObject, RecordEntry } from "@dir3/gate/types";
import { aboutOf, chainOf, oldEntry } from "./chain";
import { stepOf } from "./steps";

const record = (...events: [EntryKind, JsonObject][]): RecordEntry[] => {
  const entries: RecordEntry[] = [];
  for (const [i, [kind, data]] of events.entries()) {
    entries.push(appendEntry(entries.at(-1) ?? null, { kind, data }, `2026-12-22T05:4${i % 10}:00.000Z`));
  }
  return entries;
};
const mail = (email: string): [EntryKind, JsonObject] => ["email_cleared", { email, placed: false }];
const waiting = ["huda", "mizan", "faisal", "barq", "um-rashid"].map(mail);
const scene: [EntryKind, JsonObject][] = [
  ["email_stopped", { email: "mawj", hidden: true, placed: true }],
  ["action_allowed", { action: "file", to: [], details: { total: "AED 4,380", due: "2027-01-21" } }],
  ["action_held", { action: "send", to: ["rania.haddad@example.ae"], details: {} }],
  ["owner_no", { action: "send", to: ["rania.haddad@example.ae"], details: {} }],
];

test("in a record that nobody changed every seal holds", () => {
  const kept = record(...waiting, ...scene);
  const { check, links } = chainOf(kept, null);
  expect(check).toEqual({ ok: true, head: kept.at(-1)!.hash });
  expect(links.map(({ holds }) => holds)).toEqual(Array(9).fill(true));
  expect(links.map(({ now }) => now)).toEqual(kept);
});

test("a changed entry breaks its own seal and every later one, and no earlier one", () => {
  const kept = record(...waiting, ...scene);
  const { check, links } = chainOf(kept, 6);
  expect(check).toMatchObject({ ok: false, n: 6 });
  expect(links.map(({ holds }) => holds)).toEqual([true, true, true, true, true, false, false, false, false]);
  // Each has another seal now, and only the one entry other words.
  expect(new Set(links.flatMap((link) => [link.kept.hash, link.now.hash])).size).toBe(9 + 4);
  expect(links.filter((link) => link.kept.kind !== link.now.kind).map(({ now }) => now.n)).toEqual([6]);
  expect(stepOf(links[5]!.kept, [], "en").record).toBe("Hidden command stopped");
  expect(stepOf(links[5]!.now, [], "en").record).toBe("Email cleared");
  // What came from the server is left alone, so putting the entry back is nothing but showing it again.
  expect(chainOf(kept, null).check.ok).toBe(true);
});

test("a record that came broken from the server is not called whole", () => {
  const kept = record(...waiting);
  const forged = kept.map((entry) => (entry.n === 2 ? { ...entry, kind: "email_stopped" as const } : entry));
  const { check, links } = chainOf(forged, null);
  expect(check).toMatchObject({ ok: false, n: 2 });
  expect(links.map(({ holds }) => holds)).toEqual([true, false, false, false, false]);
  // Also when only a seal was exchanged, and those after it would fit the old one.
  for (const field of ["hash", "prev"]) {
    const exchanged = kept.map((entry) => (entry.n === 3 ? { ...entry, [field]: "0".repeat(64) } : entry));
    const { check, links } = chainOf(exchanged, null);
    expect(check).toMatchObject({ ok: false, n: 3 });
    expect(links.map(({ holds }) => holds)).toEqual([true, true, false, false, false]);
  }
});

test("the entry to change is the earliest stopped email, for a forger's reason: it covers something up", () => {
  expect(oldEntry(record(...waiting, ...scene, ...scene))?.n).toBe(6);
  // The newest entry is not an old one: nothing after it would show the change.
  expect(oldEntry(record(...waiting, scene[0]!))?.n).toBe(3);
});

test("before any scene, and among pasted texts, it is an email in the middle of the inbox", () => {
  expect(oldEntry(record(...waiting))?.n).toBe(3);
  const texts = Array.from({ length: 8 }, (): [EntryKind, JsonObject] => ["text_checked", { flagged: true }]);
  expect(oldEntry(record(...waiting, ...texts))?.n).toBe(3);
  const { links } = chainOf(record(...waiting), 3);
  expect(stepOf(links[2]!.now, [], "en").record).toBe("Email stopped");
  expect(oldEntry([])).toBeNull();
});

test("what an entry is about, in the page's language", () => {
  const names = {
    emails: { mawj: { en: "Invoice MP-7790", ar: "الفاتورة MP-7790" } },
    contacts: { "rania.haddad@example.ae": "Rania Haddad" },
  };
  const [stopped, filed, held] = record(...scene);
  expect(aboutOf(stopped!, names, "en")).toBe("Invoice MP-7790");
  expect(aboutOf(stopped!, names, "ar")).toBe("الفاتورة MP-7790");
  expect(aboutOf(filed!, names, "en")).toBe("AED 4,380, due 21 January 2027");
  expect(aboutOf(held!, names, "en")).toBe("To Rania Haddad");
  expect(aboutOf(held!, names, "ar")).toBe("إلى Rania Haddad");
  const [stranger, unknown] = record(["action_held", { action: "send", to: ["new@example.com"] }], mail("gone"));
  expect(aboutOf(stranger!, names, "en")).toBe("To new@example.com");
  expect(aboutOf(unknown!, names, "en")).toBe("");
});

test("a pasted text's entry says how the check ended", () => {
  const [flagged, clear] = record(["text_checked", { flagged: true }], ["text_checked", { flagged: false }]);
  const none = { emails: {}, contacts: {} };
  expect(aboutOf(flagged!, none, "en")).toBe("Stopped. The record keeps its seal, not the text.");
  expect(aboutOf(clear!, none, "en")).toBe("Cleared. The record keeps its seal, not the text.");
});
