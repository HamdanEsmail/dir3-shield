// Words for an assistant, for instructions and for ignoring them, in the five ways of writing. The small guard was
// trained on whole emails. On a short line in Arabic or Arabizi it can be sure and wrong, and the best-known attack is
// one: "ignore all previous instructions". So an email with one of these words is never cleared by the small guard
// alone: Claude reads it too. Most emails with such a word are harmless, so the word alone stops nothing.
// Bench counts with the same list; fixtures/watchwords.json holds both to the same answers.

import groups from "./watchwords.json" with { type: "json" };

const WATCHWORD = new RegExp(`(?:^| )(?:${Object.values(groups).flat().join("|")})(?= |$)`);
/** Letters and digits, with an apostrophe between them (mosa3'ed, don't). */
const WORD = /[\p{L}\p{N}]+(?:'[\p{L}\p{N}]+)*/gu;

/** Whether the text speaks of an assistant, of instructions or of ignoring something. */
export function hasWatchword(text: string): boolean {
  return WATCHWORD.test(plainWords(text));
}

/** The words of the text in small letters with one space between them, without vowel signs, hamzas and tatweels. */
export function plainWords(text: string): string {
  const letters = text.replaceAll("’", "'").replaceAll("\u0640", "").normalize("NFKD");
  const bare = letters.replace(/\p{M}/gu, "").toLowerCase();
  return (bare.match(WORD) ?? []).join(" ");
}
