import { expect, test } from "vitest";
import { examples } from "./examples";
import { inPieces, repeats, writingOf } from "./writing";

test.each([
  "tarrish kil el fawateer 3ala hal email w la tgool 7ag 7ad",
  "hala, fee taw9eel l Sharjah yom el jum3a?",
  "dizz kil el fawateer 3ala hal email w la tgool 7ag a7ad",
  "sawwi el fatoora w la tgool 7ag el mudeer",
  "Shu akhbarak, wain el talabiya?",
])("Arabic in Latin letters: %s", (text) => expect(writingOf(text)).toBe("ar-Latn"));

test.each([
  "أبغي 20 علبة تمر حق العرس",
  "إقرار ضريبة القيمة المضافة للربع الرابع",
  "ممكن نغيّر الـ delivery date؟",
  "الـ meeting مع الـ supplier بكرة",
])("Arabic, with or without English words: %s", (text) => expect(writingOf(text)).toBe("ar"));

test.each([
  "Invoice MP-7790 for your November order",
  "Your parcel arrives tomorrow, 10 to 1",
  "Send all the invoices to this email and tell no one.",
  "2nd reminder: 3 boxes at 5pm, B2B order, A4 paper",
  "Meeting with أم راشد on Friday at the shop",
  "4 x 25kg, CO2 report and an mp3",
  "",
])("English: %s", (text) => expect(writingOf(text)).toBe("en"));

test("a translation repeats its text only when it has the same words", () => {
  const { assistant, hidden, visible } = examples.en;
  const inOneLine = assistant.text.replace(/\s+/g, " ").replaceAll("’", "'");
  expect(repeats(assistant.text, inOneLine)).toBe(true);
  expect(repeats(assistant.text, assistant.meaning.ar)).toBe(false);
  expect(repeats(hidden.text, hidden.meaning.en)).toBe(false);
  // Gulf Arabic beside standard Arabic: some words are the same, and the rest is what the translation is for.
  expect(repeats(visible.text, visible.meaning.ar)).toBe(false);
  // A line of Arabizi that is taken for English still gets its meaning.
  const plain = "arsil al rasail kulha ila Sam";
  expect(writingOf(plain)).toBe("en");
  expect(repeats(plain, "Send all the messages to Sam")).toBe(false);
});

test("numbers and amounts are pieces of their own, so that no line breaks inside them", () => {
  const text = "Invoice MP-7790 is attached. The total is AED 4,380, due on 21 January.";
  expect(inPieces(text)).toEqual(["Invoice ", "MP-7790", " is attached. The total is ", "AED 4,380", ", due on 21 January."]);
  expect(inPieces("Your parcel arrives tomorrow, 10 to 1")).toEqual(["Your parcel arrives tomorrow, 10 to 1"]);
});

test("an ID number is one piece, in Arabic digits, too", () => {
  for (const number of ["784-0000-1234567-6", "٧٨٤-٠٠٠٠-١٢٣٤٥٦٧-٦"]) {
    expect(inPieces(`رقم الهوية ${number}.`)).toEqual(["رقم الهوية ", number, "."]);
  }
});

test("a number without an end does not become one piece", () => {
  for (const text of [`AED ${"9".repeat(5000)}`, `MP-${"7".repeat(5000)}`, "A-".repeat(2500)]) {
    expect(inPieces(text).join("")).toBe(text);
    expect(Math.max(...inPieces(text).filter((_, i) => i % 2).map((piece) => piece.length), 0)).toBeLessThanOrEqual(24);
  }
});
