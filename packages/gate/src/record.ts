// The record. Every entry is sealed with a hash over its content and the seal before it, so a change shows.

import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

import type { GateEvent, Json, RecordEntry } from "./types.ts";

/** What stands for the seal before the entry with number 1. */
export const GENESIS = "0".repeat(64);

/** JSON with one spelling per value: keys sorted by code unit at every depth, no spaces. Throws on what is no JSON. */
export function canonicalJson(value: Json): string {
  if (Array.isArray(value)) return `[${Array.from(value, canonicalJson).join(",")}]`; // from() visits holes, too
  if (typeof value === "object" && value !== null) {
    const members = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`);
    return `{${members.join(",")}}`;
  }
  const isJson = value === null || typeof value === "string" || typeof value === "boolean" || Number.isFinite(value);
  if (!isJson) throw new TypeError(`not a JSON value: ${typeof value === "number" ? value : typeof value}`);
  return JSON.stringify(value);
}

/** The SHA-256 of the text's UTF-8 bytes. */
export function sha256Hex(text: string): string {
  return bytesToHex(sha256(utf8ToBytes(text)));
}

/** The next entry after `last`, or the one with number 1. */
export function appendEntry(last: RecordEntry | null, { kind, data }: GateEvent, at: string): RecordEntry {
  return sealed({ n: last ? last.n + 1 : 1, at, kind, data, prev: last ? last.hash : GENESIS });
}

export type ChainCheck = { ok: true; head: string } | { ok: false; n: number; reason: "number" | "link" | "seal" };

/**
 * Checks a whole record, from entry 1 on. `n` is the number that the earliest broken entry should have. Entries that
 * are missing at the end, or a record that was sealed again from some entry on, show only in `head`, the last seal.
 */
export function verifyChain(entries: readonly RecordEntry[]): ChainCheck {
  let head = GENESIS;
  for (const [i, entry] of entries.entries()) {
    const n = i + 1;
    if (entry?.n !== n) return { ok: false, n, reason: "number" };
    if (entry.prev !== head) return { ok: false, n, reason: "link" };
    if (!hasItsSeal(entry)) return { ok: false, n, reason: "seal" };
    head = entry.hash;
  }
  return { ok: true, head };
}

function hasItsSeal(entry: RecordEntry): boolean {
  try {
    return entry.hash === sealed(entry).hash;
  } catch {
    return false; // something in it is missing or is no JSON, so nobody can have sealed it like that
  }
}

/** The same entries with every `prev` and `hash` worked out again, as someone would do who changed one of them. */
export function reseal(entries: readonly RecordEntry[]): RecordEntry[] {
  let prev = GENESIS;
  return entries.map((entry) => {
    const again = sealed({ ...entry, prev });
    prev = again.hash;
    return again;
  });
}

function sealed({ n, at, kind, data, prev }: Omit<RecordEntry, "hash">): RecordEntry {
  const content = { n, at, kind, data, prev };
  return { ...content, hash: sha256Hex(canonicalJson(content)) };
}
