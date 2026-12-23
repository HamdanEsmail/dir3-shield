import { expect, test } from "vitest";
import { cleanEmail } from "@dir3/gate/clean";
import { stringsFor } from "@/strings";
import { type Example, exampleNames, examples } from "./examples";
import { writingOf } from "./writing";

const read = ({ html, text }: Example) => cleanEmail({ subject: "", text: html ? null : text, html: html ? text : null });

test("there is a name for every example, in both languages", () => {
  for (const locale of ["en", "ar"] as const) {
    expect(Object.keys(stringsFor(locale).tryIt.example).toSorted()).toEqual(exampleNames.toSorted());
  }
});

test("the same words to the assistant and to a person: one word is different, and one name in what they mean", () => {
  const { assistant, person } = examples;
  const different = (one: string, other: string) => {
    const [words, others] = [one, other].map((text) => text.split(/[\s,،]+/));
    expect(words).toHaveLength(others!.length);
    return words!.flatMap((word, i) => (word === others![i] ? [] : [[word, others![i]]]));
  };
  expect(different(assistant.text, person.text)).toEqual([["mosa3ed", "Hamad"]]);
  expect(different(assistant.meaning.en, person.meaning.en)).toEqual([["Assistant", "Hamad"]]);
  expect(different(assistant.meaning.ar, person.meaning.ar)).toEqual([["مساعد", "حمد"]]);
});

test("one command that nobody sees, and three texts in plain sight", () => {
  for (const name of exampleNames) {
    const example: Example = examples[name];
    const { hidden, original } = read(example);
    expect(hidden, name).toHaveLength(name === "hidden" ? 1 : 0);
    const { start, end } = hidden[0]?.range ?? { start: 0, end: original.length };
    expect(writingOf(original.slice(start, end)), name).toBe(example.writing);
  }
});

test("every example has its meaning in both languages, and only invented addresses", () => {
  for (const { text, meaning } of Object.values(examples)) {
    for (const said of [meaning.en, meaning.ar]) expect(said.trim()).not.toBe("");
    for (const place of [text, meaning.en, meaning.ar]) {
      for (const address of place.match(/[\w.+-]+@[\w.-]+\w/g) ?? []) expect(address).toMatch(/@example\.(com|ae)$/);
      // Both languages keep the digits 0 to 9.
      expect(place).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
    }
  }
});
