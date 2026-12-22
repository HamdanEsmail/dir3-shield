// Finds the words that a model quoted. A quote that is not in the text word for word has no place.

import { toGuardText, toOriginal, trimRange } from "./clean.ts";
import type { CleanEmail, Range } from "./types.ts";

/** Of several copies, one that touches hidden text wins, then one in the body, then the earliest. */
export function placeQuote(quote: string | null, clean: CleanEmail): Range | null {
  if (quote === null || quote.trim() === "") return null;
  const { guardText, original, subjectEnd } = clean;
  const body = toGuardText(clean, { start: subjectEnd + 2, end: original.length }).start;
  const copies = [
    copyInHidden(quote, clean, body),
    copyInHidden(quote, clean, 0),
    guardText.indexOf(quote, body),
    guardText.indexOf(quote),
  ];
  const start = copies.find((copy) => copy !== -1);
  if (start === undefined) return null;
  return toOriginal(clean, trimRange(guardText, { start, end: start + quote.length }));
}

/** The earliest copy from `start` on that shares a character with hidden text, or -1. */
function copyInHidden(quote: string, clean: CleanEmail, start: number): number {
  let copy = clean.guardText.indexOf(quote, start);
  for (const { range } of clean.hidden) {
    const hidden = toGuardText(clean, range);
    const earliest = hidden.start - quote.length + 1;
    if (copy !== -1 && copy < earliest) copy = clean.guardText.indexOf(quote, earliest);
    if (copy < hidden.end) return copy; // -1 as well: there are no more copies
  }
  return -1;
}
