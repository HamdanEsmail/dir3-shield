import { expect, test } from "vitest";
import { boards } from "./boards";

const views = Object.entries(boards);

test("the entries of a board form a chain", () => {
  for (const [name, { seals, steps }] of views) {
    for (const entries of [seals, steps]) {
      entries.forEach((entry, i) => {
        expect(entry.hash, name).toMatch(/^[0-9a-f]{64}$/);
        if (i === 0) return;
        expect(entry.n, name).toBe(entries[i - 1]!.n + 1);
        expect(entry.prev, name).toBe(entries[i - 1]!.hash);
      });
    }
    expect(seals.length, name).toBeLessThanOrEqual(3);
  }
});

test("the board with long texts is as long as it says", () => {
  const { letter, inbox } = boards.long;
  const words = letter!.body.flatMap(({ text }) => text.split(/\s+/));
  expect(Math.max(...words.map((word) => word.length))).toBe(90);
  expect(inbox[0]!.from).toHaveLength(60);
});

test("only invented addresses", () => {
  const addresses = JSON.stringify(boards).match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) ?? [];
  expect(addresses).not.toEqual([]);
  for (const address of addresses) expect(address).toMatch(/@example\.(com|ae)$/);
});
