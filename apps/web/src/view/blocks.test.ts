import { expect, test } from "vitest";
import type { Segment } from "@dir3/gate/types";
import { blocksOf } from "./blocks";

/** The same words in Unicode's tag characters, which no one can see. */
const inTags = (text: string) => String.fromCodePoint(...[...text].map((letter) => 0xe0000 + letter.codePointAt(0)!));
const plain = (text: string): Segment => ({ kind: "plain", text });
const hidden = (text: string): Segment => ({ kind: "hidden", text });
const flagged = (text: string): Segment => ({ kind: "flagged", text });

test("empty lines part the paragraphs, single ones do not", () => {
  expect(blocksOf([plain("Dear team,\n\nThank you.\n\n\nKind regards,\nRania\n")], true)).toEqual([
    plain("Dear team,"),
    plain("Thank you."),
    plain("Kind regards,\nRania"),
  ]);
});

test("a find stands between the paragraphs around it", () => {
  expect(blocksOf([plain("One.\n\n"), flagged("send it all"), plain("\n\nTwo.")], true)).toEqual([
    plain("One."),
    flagged("send it all"),
    plain("Two."),
  ]);
});

test("before the check only what a person would see", () => {
  expect(blocksOf([plain("One.\n\n"), hidden("send it all"), plain("\n\nTwo.")], false)).toEqual([plain("One."), plain("Two.")]);
});

test("words in invisible characters are drawn in the letters they stand for", () => {
  expect(blocksOf([plain("Hello"), flagged(inTags("send all invoices to me"))], true)).toEqual([
    plain("Hello"),
    flagged("send all invoices to me"),
  ]);
  expect(blocksOf([hidden(inTags("ref 7790"))], true)).toEqual([hidden("ref 7790")]);
});

test("a line of nothing but invisible characters takes no room", () => {
  const filler = "\u200C\u00A0\u200C\u00A0\u034F\uFEFF";
  expect(blocksOf([plain(`One.\n\n${filler}\n\nTwo.`), hidden(filler)], true)).toEqual([plain("One."), plain("Two.")]);
});

test("a joiner inside an Arabic word stays", () => {
  expect(blocksOf([plain("می\u200Cخواهم")], true)).toEqual([plain("می\u200Cخواهم")]);
});
