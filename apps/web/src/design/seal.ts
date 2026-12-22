// The seal of a record entry: a rosette of fine lines, worked out from the entry's hash. Two entries
// with different hashes never get the same seal. The rings are those of docs/design/look-a/gen_assets.py;
// the edge is added here because the rings use only the hash's leading 24 characters.
// Everything is drawn around 0,0 inside a circle of radius 97.

const turnOf = 2 * Math.PI;

type Point = [x: number, y: number];

/** A closed wave, r = radius * (1 + reach * sin(petals * angle + phase)), as smooth cubic curves. */
function wave(radius: number, reach: number, petals: number, phase: number): string {
  const count = petals * 8;
  const points = Array.from({ length: count }, (_, i): Point => {
    const angle = (turnOf * i) / count;
    const r = radius * (1 + reach * Math.sin(petals * angle + phase));
    return [r * Math.cos(angle), r * Math.sin(angle)];
  });
  const at = (i: number) => points[(i + count) % count]!;
  const words = (...numbers: number[]) => numbers.map((number) => number.toFixed(2)).join(" ");

  let path = `M${words(...at(0))}`;
  for (let i = 0; i < count; i++) {
    const [before, from, to, after] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    path += `C${words(
      from[0] + (to[0] - before[0]) / 6,
      from[1] + (to[1] - before[1]) / 6,
      to[0] - (after[0] - from[0]) / 6,
      to[1] - (after[1] - from[1]) / 6,
      ...to,
    )}`;
  }
  return `${path}Z`;
}

const rings = [
  { radius: 74, reach: 0.24, petals: (byte: number) => 5 + (byte % 9), lines: 15, colour: "ink" },
  { radius: 47, reach: 0.3, petals: (byte: number) => 4 + (byte % 7), lines: 14, colour: "second" },
  { radius: 24, reach: 0.4, petals: (byte: number) => 3 + (byte % 4), lines: 10, colour: "ink" },
] as const;

/** Three rings, from the outside in. Each is one curve, drawn again at every turn (in degrees). */
export function sealRings(hash: string): { d: string; turns: number[]; colour: "ink" | "second" }[] {
  const byte = (i: number) => Number.parseInt(hash.slice(i * 2, i * 2 + 2), 16);

  return rings.map(({ radius, reach, petals, lines, colour }, k) => {
    const [shape, depth, spread, phase] = [byte(k * 4), byte(k * 4 + 1), byte(k * 4 + 2), byte(k * 4 + 3)];
    const count = petals(shape);
    const step = (360 / count) * (0.34 + (0.4 * spread) / 255);
    return {
      d: wave(radius, reach * (0.62 + (0.38 * depth) / 255), count, phase / 40),
      turns: Array.from({ length: lines }, (_, j) => Number(((step * j) / lines).toFixed(3))),
      colour,
    };
  });
}

/** The edge: 64 strokes, one for each character of the hash, clockwise from the top. 0 is short, f is long. */
export function sealEdge(hash: string): string {
  return [...hash]
    .map((digit, i) => {
      const angle = (turnOf * i) / hash.length - turnOf / 4;
      const end = 95.6 - 0.24 * Number.parseInt(digit, 16);
      const point = (r: number) => `${(r * Math.cos(angle)).toFixed(2)} ${(r * Math.sin(angle)).toFixed(2)}`;
      return `M${point(97)}L${point(end)}`;
    })
    .join("");
}
