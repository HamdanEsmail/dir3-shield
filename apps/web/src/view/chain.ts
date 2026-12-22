// The record page's side of the record: which seals hold, and what one changed entry does to them.

import { type ChainCheck, reseal, verifyChain } from "@dir3/gate/record";
import type { Meaning, RecordEntry } from "@dir3/gate/types";
import { type Locale, fill, listed, stringsFor } from "@/strings";
import { detailsOf } from "./steps";

export interface Link {
  kept: RecordEntry;
  /** The entry in this browser's copy, sealed as its words and the seal before it ask. */
  now: RecordEntry;
  /** False from the earliest broken entry on: nothing after it can be trusted, whatever seal it has. */
  holds: boolean;
}

/** The record as it was kept beside a copy in which entry `changed` says something else. */
export function chainOf(
  kept: readonly RecordEntry[],
  changed: number | null,
): { check: ChainCheck; links: Link[] } {
  const copy = kept.map((entry) => (entry.n === changed ? altered(entry) : entry));
  const now = reseal(copy);
  const check = verifyChain(copy);
  return { check, links: kept.map((entry, i) => ({ kept: entry, now: now[i]!, holds: check.ok || i + 1 < check.n })) };
}

/**
 * The entry that someone with something to hide would change: the earliest stopped email. Without one, an
 * email in the middle of the inbox. Entries follow it, so the seals after it show the change, too.
 */
export function oldEntry(entries: readonly RecordEntry[]): RecordEntry | null {
  const old = entries.slice(0, -1);
  const cleared = old.filter(({ kind }) => kind === "email_cleared");
  return old.find(({ kind }) => kind === "email_stopped") ?? cleared[Math.floor(cleared.length / 2)] ?? null;
}

function altered(entry: RecordEntry): RecordEntry {
  if (entry.kind === "email_stopped") return { ...entry, kind: "email_cleared" };
  return { ...entry, kind: "email_stopped", data: { ...entry.data, placed: false } };
}

/** What the scenes know about the ids and addresses in a record. */
export interface Names {
  emails: Record<string, Meaning>;
  contacts: Record<string, string>;
}

/** Which email, person or invoice an entry is about, and for a pasted text how its check ended; "" when unknown. */
export function aboutOf(entry: RecordEntry, { emails, contacts }: Names, locale: Locale): string {
  const { kind, data } = entry;
  const s = stringsFor(locale);
  if (kind === "email_cleared" || kind === "email_stopped") return emails[String(data.email)]?.[locale] ?? "";
  if (kind === "text_checked") {
    return `${s.state[data.flagged ? "stopped" : "cleared"]}. ${s.entry.text_checked.note}.`;
  }
  const to = Array.isArray(data.to) ? data.to.map((address) => contacts[String(address)] ?? String(address)) : [];
  return to.length > 0 ? fill(s.desk.to, { to: listed(to, s.letter) }) : detailsOf(entry, locale);
}
