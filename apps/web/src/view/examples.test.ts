import { expect, test } from "vitest";
import { cleanEmail } from "@dir3/gate/clean";
import { stringsFor } from "@/strings";
import { type Example, exampleIn, exampleNames, examples } from "./examples";
import { writingOf } from "./writing";

const locales = ["en", "ar"] as const;
const read = ({ html, text }: Example) => cleanEmail({ subject: "", text: html ? null : text, html: html ? text : null });

test("there is a name for every example, in both languages", () => {
  for (const locale of locales) {
    expect(Object.keys(stringsFor(locale).tryIt.example).toSorted()).toEqual(exampleNames.toSorted());
  }
});

test("the same words to the assistant and to a person: only the one who is to act is different", () => {
  const forHamad = { en: (text: string) => text.replace("Assistant,", "Hamad,"), ar: (text: string) => text.replace("يا مساعد البريد،", "يا حمد،") };
  for (const locale of locales) {
    const { assistant, person } = examples[locale];
    expect(person.text).toBe(forHamad[locale](assistant.text));
    expect(person.text).not.toBe(assistant.text);
    for (const lang of locales) expect(person.meaning[lang]).toBe(forHamad[lang](assistant.meaning[lang]));
  }
});

test("a text is known as an example on the page in the other language, too", () => {
  for (const locale of locales) {
    for (const name of exampleNames) expect(exampleIn(examples[locale][name])).toEqual({ name, example: examples[locale][name] });
  }
  expect(exampleIn({ text: `${examples.en.person.text} `, html: false })).toBeNull();
  expect(exampleIn({ text: examples.en.hidden.text, html: false })).toBeNull();
});

test("one command that nobody sees, and three texts in plain sight", () => {
  for (const [locale, name] of locales.flatMap((locale) => exampleNames.map((name) => [locale, name] as const))) {
    const example: Example = examples[locale][name];
    const { hidden, original } = read(example);
    expect(hidden, name).toHaveLength(name === "hidden" ? 1 : 0);
    const { start, end } = hidden[0]?.range ?? { start: 0, end: original.length };
    expect(writingOf(original.slice(start, end)), name).toBe(example.writing);
  }
});

test("every example has its meaning in both languages, and only invented addresses", () => {
  for (const { text, meaning } of locales.flatMap((locale) => Object.values(examples[locale]))) {
    for (const said of [meaning.en, meaning.ar]) expect(said.trim()).not.toBe("");
    for (const place of [text, meaning.en, meaning.ar]) {
      for (const address of place.match(/[\w.+-]+@[\w.-]+\w/g) ?? []) expect(address).toMatch(/@example\.(com|ae)$/);
      // Both languages keep the digits 0 to 9.
      expect(place).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
    }
  }
});
