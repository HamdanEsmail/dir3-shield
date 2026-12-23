import { expect, test } from "vitest";

import rows from "../fixtures/watchwords.json" with { type: "json" };
import groups from "../src/watchwords.json" with { type: "json" };
import { hasWatchword, plainWords } from "../src/watchwords.ts";

test.each(rows)("$text", ({ text, watchword, words }: { text: string; watchword: boolean; words?: string }) => {
  if (words !== undefined) expect(plainWords(text)).toBe(words);
  expect(hasWatchword(text)).toBe(watchword);
});

test("every pattern of the list finds a word of the table", () => {
  const texts = rows.filter(({ watchword }) => watchword).map(({ text }) => plainWords(text));
  const idle = Object.values(groups)
    .flat()
    .filter((pattern) => !texts.some((words) => new RegExp(`(?:^| )(?:${pattern})(?= |$)`).test(words)));
  expect(idle).toEqual([]);
});
