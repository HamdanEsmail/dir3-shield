// A message in pieces: its words, and masks over the private data in it.

import type { PrivateKind } from "@dir3/gate/types";
import type { Locale } from "@/strings";
import type { OutgoingView, Piece } from "./types";

/** The kinds of private data that Dir3 has covered in a message, each one once. */
export function coveredIn({ subject, note, email }: OutgoingView): PrivateKind[] {
  const kinds = [...subject, ...note, ...(email?.text ?? [])].map(({ covered }) => covered);
  return [...new Set(kinds)].filter((kind) => kind !== null);
}

export const covers = (message: OutgoingView | null): boolean => message !== null && coveredIn(message).length > 0;

/** The paragraphs of a text, each one in its pieces. Empty lines part them, and none stands at an end. */
export function paragraphsOf(pieces: readonly Piece[]): Piece[][] {
  const paragraphs: Piece[][] = [[]];
  for (const { text, covered } of pieces) {
    const [here = "", ...next] = covered ? [text] : text.split(/\n{2,}/);
    paragraphs.at(-1)!.push({ text: here, covered });
    paragraphs.push(...next.map((words) => [{ text: words, covered }]));
  }
  return paragraphs
    .map((paragraph) => paragraph.filter(({ text }) => text !== ""))
    .filter((paragraph) => paragraph.some(({ text }) => text.trim() !== ""));
}

/** A stretch as it stands on the sheet. `words` is what stood there before the mask; null when the page does not know. */
export interface Stretch extends Piece {
  words: string | null;
}

/** One paragraph of the message: what the assistant wrote, or a part of the email in both languages. */
export type Passage = { lang: Locale | null; stretches: Stretch[] }[];

/** The message in paragraphs. `before` is the same email as nobody had looked at it yet. */
export function passagesOf({ note, email }: OutgoingView, before: OutgoingView): Passage[] {
  const unknown = (piece: Piece): Stretch => ({ ...piece, words: piece.covered ? null : piece.text });
  const own = paragraphsOf(note).map((pieces): Passage => [{ lang: null, stretches: pieces.map(unknown) }]);
  if (!email) return own;

  const english = paragraphsOf(email.english);
  const englishBefore = paragraphsOf(before.email?.english ?? []);
  const arabicBefore = paragraphsOf(before.email?.text ?? []);
  const both = paragraphsOf(email.text).map((arabic, i): Passage => [
    { lang: "en", stretches: withWords(english[i] ?? [], englishBefore[i] ?? []) },
    { lang: "ar", stretches: withWords(arabic, arabicBefore[i] ?? []) },
  ]);
  return [...own, ...both];
}

/** A paragraph with the words under its masks, read off the paragraph as it was. */
function withWords(paragraph: readonly Piece[], before: readonly Piece[]): Stretch[] {
  const whole = before.map(({ text }) => text).join("");
  let at = 0;
  return paragraph.map((piece, i) => {
    if (!piece.covered) {
      at = whole.indexOf(piece.text, at) + piece.text.length;
      return { ...piece, words: piece.text };
    }
    const next = paragraph[i + 1];
    const end = next ? whole.indexOf(next.text, at) : whole.length;
    return { ...piece, words: whole.slice(at, end) || null };
  });
}
