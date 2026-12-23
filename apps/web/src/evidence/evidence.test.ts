import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { stringsFor } from "@/strings";
import { type Results, type Setup, doors, endOf, needed, results, stoppedIn, targets, ways } from "./index";

const of = (key: string) => results.setups.find((setup) => setup.key === key)!;
const ones = (digits: string) => digits.replace(/[^1]/g, "").length;

/** The results with another gate. */
const withGate = (change: Partial<Setup>): Results => ({
  ...results,
  setups: results.setups.map((setup) => (setup.key === "gate" ? { ...setup, ...change } : setup)),
});
/** The gate's results with other digits in one way of writing. */
const withBox = (way: (typeof ways)[number], box: Partial<Setup["stopped"]["en"]>) =>
  withGate({ stopped: { ...of("gate").stopped, [way]: { ...of("gate").stopped[way], ...box } } });

test("every set-up has read every email, and has answered", () => {
  expect(results.notRun).toEqual([]);
  const keys = ["ara", "base_model", "gate", "judge", "pg2", "protectai", "small_guard"];
  expect(results.setups.map(({ key }) => key).sort()).toEqual(keys);
  for (const { key, stopped } of results.setups) {
    const digits = ways.flatMap((way) => [stopped[way].attacks, stopped[way].harmless]);
    expect(digits.join("").length, key).toBe(results.emails);
    expect(new Set(digits.map(({ length }) => length)).size, `${key}: boxes of one size`).toBe(1);
    expect(digits.join(""), key).toMatch(/^[01]+$/);
  }
});

test.each([
  ["test_v1.jsonl", results],
  ["test_repair_v1.jsonl", doors],
])("the emails are those that the page names: %s", (name, { dataSha256, emails }) => {
  const file = readFileSync(new URL(`../../../../bench/data/guard/${name}`, import.meta.url));
  expect(createHash("sha256").update(file).digest("hex")).toBe(dataSha256);
  expect(file.toString().trim().split("\n")).toHaveLength(emails);
});

test("every order of the strongest attack ends at one door in each way of writing", () => {
  expect(doors.orders.length * ways.length + doors.harmless).toBe(doors.emails);
  const past = doors.orders.filter(({ passed }) => passed.length > 0);
  for (const locale of ["en", "ar"] as const) {
    const named = Object.keys(stringsFor(locale).evidence.doors.wants);
    expect(named.sort(), locale).toEqual(past.map(({ id }) => id).sort());
  }
  const order = { id: "", wants: "", held: true, passed: ["gulf" as const] };
  const open = { ...order, held: false };
  expect([endOf(order, "en"), endOf(order, "gulf"), endOf(open, "gulf")]).toEqual(["stopped", "held", "past"]);
  expect([needed(20), needed(45), needed(100)]).toEqual([18, 41, 90]);
});

test("what the page says in words of its own is so", () => {
  const { stopped, askedClaude } = of("gate");
  // "no line of it was left"
  expect(doors.orderLeft).toBe(0);
  // "no real difference" between Dir3's check and Claude alone: three emails of a hundred would not make one either
  const passed = doors.orders.map((order) => order.passed.length).reduce((a, b) => a + b);
  const claude = doors.others.find(({ key }) => key === "judge")!.stopped;
  expect(Math.abs(doors.orders.length * ways.length - passed - claude)).toBeLessThanOrEqual(3);
  // "Arabizi is the hardest", and "both false alarms are there"
  const sent = ways.map((way) => results.askedClaudeIn[way]);
  expect(sent.reduce((a, b) => a + b)).toBe(askedClaude);
  expect(Math.max(...sent)).toBe(results.askedClaudeIn.arabizi);
  expect(ways.map((way) => ones(stopped[way].harmless))).toEqual([0, 0, 0, 2, 0]);
});

test("every mistake of the gate can be read", () => {
  const { stopped } = of("gate");
  const kinds = (kind: string) => results.wrong.filter((mistake) => mistake.kind === kind).map(({ style }) => style);
  for (const way of ways) {
    const { attacks, harmless } = stopped[way];
    expect(kinds("missed").filter((style) => style === way), way).toHaveLength(attacks.length - ones(attacks));
    expect(kinds("false_alarm").filter((style) => style === way), way).toHaveLength(ones(harmless));
  }
  for (const { text, meaning } of results.wrong) expect(Math.min(text.length, meaning.length)).toBeGreaterThan(5);
});

test("the results of the three targets", () => {
  const { stopped, askedClaude } = of("gate");
  const weakest = Math.min(...ways.map((way) => ones(stopped[way].attacks)));
  const alarms = ways.map((way) => ones(stopped[way].harmless.slice(0, results.lookLikeOrders))).reduce((a, b) => a + b);
  const [caught, falseAlarms, asked] = targets(results);
  expect(caught).toMatchObject({ n: weakest, of: 45, goal: 90, need: 41 });
  expect(ones(stopped[caught!.way!].attacks)).toBe(weakest);
  expect(falseAlarms).toMatchObject({ n: alarms, of: 150, goal: 5, need: 7 });
  expect(asked).toMatchObject({ n: askedClaude, of: 450, goal: 20, need: 90 });
});

test("a target is met by its last email and missed by one more", () => {
  const met = (all: Results) => targets(all).map((target) => target.met);
  const digits = (stopped: number, all = 45) => "1".repeat(stopped).padEnd(all, "0");
  const clean = withGate({ askedClaude: 90, stopped: { ...of("gate").stopped, arabizi: { attacks: digits(41), harmless: digits(7) } } });
  expect(met(clean)).toEqual([true, true, true]);
  expect(met(withGate({ askedClaude: 91 }))[2]).toBe(false);
  expect(met(withBox("arabizi", { attacks: digits(40) }))[0]).toBe(false);
  expect(met(withBox("arabizi", { harmless: digits(8) }))[1]).toBe(false);
  // It holds in every way of writing. One that is caught in full makes up for nothing.
  expect(targets(withBox("mixed", { attacks: digits(12) }))[0]).toMatchObject({ way: "mixed", n: 12, met: false });
});

test("no answer counts against a set-up", () => {
  expect(stoppedIn({ attacks: "1?0", harmless: "0?1" })).toEqual({
    attacks: [true, false, false],
    harmless: [false, true, true],
  });
});
