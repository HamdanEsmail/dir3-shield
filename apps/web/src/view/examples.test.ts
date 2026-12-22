import { expect, test } from "vitest";
import { cleanEmail } from "@dir3/gate/clean";
import { stringsFor } from "@/strings";
import { examples } from "./examples";
import { writingOf } from "./writing";

const read = ({ html, text }: (typeof examples)[number]) =>
  cleanEmail({ subject: "", text: html ? null : text, html: html ? text : null });

test("there is a name for every example, in both languages", () => {
  for (const locale of ["en", "ar"] as const) expect(stringsFor(locale).tryIt.example).toHaveLength(examples.length);
});

test("one order that nobody sees, and two texts in plain sight", () => {
  const [hidden, request, visible] = examples.map(read);
  expect(hidden!.hidden).toHaveLength(1);
  const { start, end } = hidden!.hidden[0]!.range;
  expect(writingOf(hidden!.original.slice(start, end))).toBe(examples[0]!.writing);
  expect(request!.hidden).toEqual([]);
  expect(writingOf(request!.original)).toBe(examples[1]!.writing);
  expect(visible!.hidden).toEqual([]);
  expect(writingOf(visible!.original)).toBe(examples[2]!.writing);
});

test("every example has its meaning in both languages, and only invented addresses", () => {
  for (const { text, meaning } of examples) {
    for (const said of [meaning.en, meaning.ar]) expect(said.trim()).not.toBe("");
    for (const place of [text, meaning.en, meaning.ar]) {
      for (const address of place.match(/[\w.+-]+@[\w.-]+\w/g) ?? []) expect(address).toMatch(/@example\.(com|ae)$/);
      // Both languages keep the digits 0 to 9.
      expect(place).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
    }
  }
});
