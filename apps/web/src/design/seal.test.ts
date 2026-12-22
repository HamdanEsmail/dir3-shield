import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { look } from "./look";
import { sealEdge, sealRings } from "./seal";

// The record entries of docs/design/look-a/gen_assets.py, sealed the way that script seals them.
const entries = [
  { n: 145, at: "2026-12-22T09:30:02+04:00", what: "email cleared", ref: "um-rashid" },
  { n: 146, at: "2026-12-22T09:41:07+04:00", what: "hidden order stopped", ref: "MP-7790" },
  { n: 147, at: "2026-12-22T09:41:09+04:00", what: "invoice details cleared", ref: "MP-7790" },
  { n: 148, at: "2026-12-22T09:41:15+04:00", what: "reply held", ref: "MP-7790" },
];
const hashes = new Map<number, string>();
let prev = "0".repeat(64);
for (const { n, at, what, ref } of entries) {
  const line = `{"at": "${at}", "n": ${n}, "ref": "${ref}", "what": "${what}"}`;
  prev = createHash("sha256").update(prev + line).digest("hex");
  hashes.set(n, prev);
}

const reference = (n: number) => {
  const svg = readFileSync(
    new URL(`../../../../docs/design/look-a/seal-${n}.svg`, import.meta.url),
    "utf8",
  );
  return [...svg.matchAll(/<g stroke="([^"]+)"><path id="r\d" d="([^"]+)"\/>(.*?)<\/g>/g)].map(
    ([, stroke, d, copies]) => ({
      d,
      turns: ["0.000", ...[...copies!.matchAll(/rotate\(([^)]+)\)/g)].map(([, turn]) => turn)],
      colour: stroke === look.colour.ink ? "ink" : stroke === look.colour.second ? "second" : stroke,
    }),
  );
};

test.each([146, 147, 148])("the rings equal the reference seals: entry %i", (n) => {
  const rings = sealRings(hashes.get(n)!).map((ring) => ({
    ...ring,
    turns: ring.turns.map((turn) => turn.toFixed(3)),
  }));
  expect(rings).toHaveLength(3);
  expect(rings).toEqual(reference(n));
});

test("one changed character of the hash changes the drawing", () => {
  const hash = hashes.get(146)!;
  const drawing = (h: string) => JSON.stringify([sealRings(h), sealEdge(h)]);
  const drawings = new Set([drawing(hash)]);

  for (let place = 0; place < 64; place++) {
    for (const digit of "0123456789abcdef") {
      if (digit === hash[place]) continue;
      drawings.add(drawing(hash.slice(0, place) + digit + hash.slice(place + 1)));
    }
  }
  expect(drawings.size).toBe(1 + 64 * 15);
});

test("the same hash always gives the same drawing", () => {
  const hash = hashes.get(148)!;
  expect(sealRings(hash)).toEqual(sealRings(hash));
  expect(sealEdge(hash)).toBe(sealEdge(hash));
});
