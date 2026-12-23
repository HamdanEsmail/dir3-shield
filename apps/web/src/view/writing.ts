import type { Locale } from "@/strings";

export type Writing = "en" | "ar" | "ar-Latn";

const arabic = /\p{Script=Arabic}/gu;
const latin = /\p{Script=Latin}/gu;
/** A digit that stands for an Arabic letter inside a word: 3ala, 7ag, taw9eel, jum3a. */
const digitAsLetter = /^(?=.*[a-z]{2})(?:[A-Z]?[a-z']*[2356789][a-z']+|[a-z']+[2356789])$/;
const ordinalOrUnit = /^(?:\d(?:st|nd|rd|th|am|pm|kg|km|cm|mm|ml|gb|mb|pcs|hrs?|min|days?)|mp\d|co\d)$/i;
const arabizi = new Set("abghi abi akhbarak bukra el fawateer fee fi hal hala inta kel kil kil shlon shu tgool w wa wain yom".split(" "));
const english = new Set("a and are for from have in is new no not of on our please the this to we with you your".split(" "));

/**
 * The language of a text as a tag for `lang`: "ar-Latn" is Arabic typed in Latin letters (Arabizi).
 * It is a guess from letters and a few common words. The page uses it to have texts read aloud in the
 * right language and to know which ones need their meaning beside them; no decision hangs on it.
 */
export function writingOf(text: string): Writing {
  const arabicLetters = text.match(arabic)?.length ?? 0;
  const latinLetters = text.match(latin)?.length ?? 0;
  if (arabicLetters > (arabicLetters + latinLetters) / 4) return "ar";

  let balance = 0;
  for (const word of text.split(/[^\p{L}\d']+/u)) {
    if (digitAsLetter.test(word) && !ordinalOrUnit.test(word)) balance += 2;
    else if (arabizi.has(word.toLowerCase())) balance += 1;
    else if (english.has(word.toLowerCase())) balance -= 1;
  }
  return balance > 1 ? "ar-Latn" : "en";
}

/**
 * The languages in which a text's meaning stands beside it: the page's own, when the text is in another one. Arabic
 * and Arabizi have their English meaning on the Arabic page too: many who look at this page do not read Arabic.
 */
export const meaningsBeside = (writing: Writing, locale: Locale): Locale[] =>
  (["ar", "en"] as const).filter((lang) => lang !== writing && (lang === "en" || locale === "ar"));

/** The words of a text, whatever stands between them. */
const wordsOf = (text: string) => [...new Set(text.toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu))];

/**
 * Whether a translation has the same words as its text: that of an English email into English has. It asks the words and
 * not `writingOf`, whose guess can take a line of Arabizi for English, and that line would then lose its meaning.
 */
export function repeats(text: string, translation: string): boolean {
  const [said, again] = [wordsOf(text), wordsOf(translation)];
  return said.filter((word) => again.includes(word)).length >= 0.8 * Math.max(said.length, again.length);
}

/** A number with hyphens, such as MP-7790 or an ID number, or an amount with its currency, such as AED 4,380. */
const wholeNumber = /((?:[A-Za-z0-9\u0660-\u0669]{1,7}-){1,3}[\d\u0660-\u0669]{1,8}|\b[A-Z]{3} \d(?:[\d,.]{0,10}\d)?)/;

/** The text in pieces. Every second piece is a number that no line should break: at its hyphen or its space it would. */
export const inPieces = (text: string): string[] => text.split(wholeNumber);
