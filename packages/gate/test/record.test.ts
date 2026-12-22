import { expect, test } from "vitest";

import { appendEntry, canonicalJson, GENESIS, reseal, sha256Hex, verifyChain } from "../src/record.ts";
import type { GateEvent, Json, RecordEntry } from "../src/types.ts";

const EVENTS: GateEvent[] = [
  { kind: "email_cleared", data: { email: "mail-1", score: 0.02 } },
  { kind: "email_stopped", data: { email: "mail-2", score: 0.97 } },
  { kind: "action_allowed", data: { action: "file", to: [] } },
  { kind: "action_held", data: { action: "send", to: ["rania.haddad@example.ae"] } },
  { kind: "owner_no", data: { question: "q-1" } },
];

/** A record of five entries. */
function record(): RecordEntry[] {
  const entries: RecordEntry[] = [];
  for (const [i, event] of EVENTS.entries()) {
    entries.push(appendEntry(entries.at(-1) ?? null, event, `2026-12-22T05:41:0${i}.000Z`));
  }
  return entries;
}

test("canonical JSON", () => {
  expect(canonicalJson({ b: 1, a: { d: "ع", c: null } })).toBe('{"a":{"c":null,"d":"ع"},"b":1}');
  // By code unit: "10" before "2", capitals before small letters, a palm (its units begin with U+D83C) before U+FFFD.
  const keys = { "\uFFFD": 1, "\u{1F334}": 2, a: 3, B: 4, "2": 5, "10": 6 };
  expect(canonicalJson([[keys]])).toBe('[[{"10":6,"2":5,"B":4,"a":3,"\u{1F334}":2,"\uFFFD":1}]]');
  expect(canonicalJson(["b", "a", true, false, 0.2, -3, 1e21, {}, []])).toBe('["b","a",true,false,0.2,-3,1e+21,{},[]]');
  const text = 'a "quote", a \\ and\na line\u0001';
  const written = '"a \\"quote\\", a \\\\ and\\na line\\u0001"';
  expect(canonicalJson({ [text]: text })).toBe(`{${written}:${written}}`);

  const noJson = [undefined, Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 5n, Symbol("a"), () => 1];
  for (const value of noJson as Json[]) {
    for (const holder of [value, { a: value }, [1, value], { a: [{ b: value }] }]) {
      expect(() => canonicalJson(holder), String(value)).toThrow(TypeError);
    }
  }
  expect(() => canonicalJson(new Array(2)), "holes").toThrow("not a JSON value: undefined");
  expect(() => canonicalJson({ score: 0 / 0 })).toThrow("not a JSON value: NaN");
});

test("a text's hash is the one of its UTF-8 bytes", () => {
  // From Python: hashlib.sha256(text.encode("utf-8")).hexdigest(). The Arabic word means "peace".
  expect(sha256Hex("")).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  expect(sha256Hex("سلام \u{1F334}")).toBe("c3dda7698feceb067c040890909abd168f98a409707da1dbebf046580c18a734");
});

test("the seal of a fixed entry", () => {
  // Both seals come from Python's hashlib, over canonical text that was typed by hand.
  const stopped = appendEntry(
    null,
    {
      kind: "email_stopped",
      data: { route: "small", score: 0.97, email: "mawj-invoice", hidden: ["tiny", "same_colour"], placed: true },
    },
    "2026-12-22T05:41:07.120Z",
  );
  expect(stopped).toEqual({
    n: 1,
    at: "2026-12-22T05:41:07.120Z",
    kind: "email_stopped",
    data: { route: "small", score: 0.97, email: "mawj-invoice", hidden: ["tiny", "same_colour"], placed: true },
    prev: GENESIS,
    hash: "bc301562ba3e716d83452d50f6426172f15941716b27c3735cba9c1c46ad9594",
  });
  // The note says: waiting for "the owner's" answer.
  const data = { to: ["rania.haddad@example.ae"], details: { note: 'بانتظار جواب "المالك"' }, action: "send" };
  const held = appendEntry(stopped, { kind: "action_held", data }, "2026-12-22T05:41:09.004Z");
  expect(held).toMatchObject({
    n: 2,
    prev: stopped.hash,
    hash: "a0ca6f2a11a13ac474fa217ca142915dd59a1654f78dee0b541cec4242a77469",
  });
});

test("a record that nobody touched verifies", () => {
  const entries = record();
  expect(entries.map(({ n }) => n)).toEqual([1, 2, 3, 4, 5]);
  expect(verifyChain(entries)).toEqual({ ok: true, head: entries[4].hash });
  expect(verifyChain([])).toEqual({ ok: true, head: GENESIS });
  // As it comes back from a store that sorts keys in its own way.
  const stored = entries.map(({ hash, prev, data, kind, at, n }) => {
    return { hash, prev, data: Object.fromEntries(Object.entries(data).reverse()), kind, at, n };
  });
  expect(verifyChain(stored)).toEqual({ ok: true, head: entries[4].hash });
});

test("a changed, removed, added or swapped entry is found by its number", () => {
  const entries = record();
  const [one, two, three, four, five] = entries;
  const changes: Partial<RecordEntry>[] = [
    { data: { email: "mail-2", score: 0.02 } },
    { data: { ...two.data, note: "" } },
    { kind: "email_cleared" },
    { at: "2026-12-22T05:41:01.001Z" },
    { hash: three.hash },
  ];
  for (const change of changes) {
    const changed = entries.with(1, { ...two, ...change });
    expect(verifyChain(changed), JSON.stringify(change)).toEqual({ ok: false, n: 2, reason: "seal" });
  }
  expect(verifyChain(entries.with(1, { ...two, prev: GENESIS }))).toEqual({ ok: false, n: 2, reason: "link" });
  expect(verifyChain(entries.with(1, { ...two, n: 7 }))).toEqual({ ok: false, n: 2, reason: "number" });

  expect(verifyChain([two, three, four, five])).toEqual({ ok: false, n: 1, reason: "number" });
  expect(verifyChain([one, two, four, five])).toEqual({ ok: false, n: 3, reason: "number" });
  expect(verifyChain([one, two, two, three, four, five])).toEqual({ ok: false, n: 3, reason: "number" });
  // One that was added with the right seal shows at the entry after it.
  const added = appendEntry(two, EVENTS[0], two.at);
  expect(verifyChain([one, two, added, three, four, five])).toEqual({ ok: false, n: 4, reason: "number" });
  expect(verifyChain([one, three, two, four, five])).toEqual({ ok: false, n: 2, reason: "number" });

  // Whoever seals one entry anew breaks the link of the next one.
  const forged = appendEntry(one, { kind: "email_cleared", data: two.data }, two.at);
  expect(verifyChain([one, forged, three, four, five])).toEqual({ ok: false, n: 3, reason: "link" });
  // The earliest broken entry is named, whatever is wrong after it.
  const twoBroken = [one, two, { ...three, at: "" }, { ...four, n: 0 }, five];
  expect(verifyChain(twoBroken)).toEqual({ ok: false, n: 3, reason: "seal" });
});

test("an entry that is not whole is found by its number, too", () => {
  const entries = record();
  const two = entries[1];
  const { at: _at, ...withoutTime } = two;
  const { data: _data, ...withoutData } = two;
  const noJson = [undefined, { score: Number.NaN }, { score: undefined }, 5n].map((data) => ({ ...two, data }));
  for (const broken of [withoutTime, withoutData, { ...two, kind: undefined }, ...noJson]) {
    expect(verifyChain(entries.with(1, broken as RecordEntry))).toEqual({ ok: false, n: 2, reason: "seal" });
  }
  for (const nothing of [null, undefined, "entry", {}]) {
    expect(verifyChain(entries.with(1, nothing as RecordEntry))).toEqual({ ok: false, n: 2, reason: "number" });
  }
});

test("sealing everything again changes the last seal", () => {
  const entries = record();
  const noted = entries[4].hash;
  const changed = entries.with(1, { ...entries[1], data: { email: "mail-2", score: 0.02 } });
  const resealed = reseal(changed);
  expect(verifyChain(resealed)).toEqual({ ok: true, head: resealed[4].hash });
  expect(resealed[4].hash).not.toBe(noted);
  const contents = (all: RecordEntry[]) => all.map(({ n, at, kind, data }) => ({ n, at, kind, data }));
  expect(contents(resealed)).toEqual(contents(changed));
  expect(reseal(entries)).toEqual(entries);
  // An end that was cut off shows in the last seal only.
  expect(verifyChain(entries.slice(0, 4))).toEqual({ ok: true, head: entries[3].hash });
});
