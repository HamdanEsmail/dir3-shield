// Reads one email: its text in reading order with the hidden text in place, the text that the guard reads, and the
// way from one to the other.

import { readHtml } from "./html.ts";
import { bothWays } from "./style.ts";
import { cleanText, plainLineBreaks } from "./text.ts";
import type { CleanEmail, HiddenText, Range, RawEmail } from "./types.ts";

export function cleanEmail(email: Pick<RawEmail, "subject" | "text" | "html">): CleanEmail {
  const subject = plainLineBreaks(email.subject);
  const body = email.html === null ? { text: plainLineBreaks(email.text ?? ""), hidden: [] } : readHtml(email.html);
  const original = `${subject}\n\n${body.text}`;
  const { text: guardText, from, to, hidden: tagged, repairs } = cleanText(original);
  const bodyStart = subject.length + 2;
  const inBody = body.hidden.map(({ range, how }) => ({
    range: { start: bodyStart + range.start, end: bodyStart + range.end },
    how,
  }));
  // Newsletters hide lines of nothing but U+200C. There is nothing in them to read or to show.
  const hidden = merge([...inBody, ...tagged]).filter(({ range }) => {
    const { start, end } = trimRange(guardText, toGuardText({ from, to }, range));
    return start < end;
  });
  return { original, subjectEnd: subject.length, guardText, from, to, hidden, repairs };
}

/** The range of `original` that a range of the guard's text came from. */
export function toOriginal(clean: CleanEmail, range: Range): Range {
  if (range.start < range.end) return { start: clean.from[range.start], end: clean.to[range.end - 1] };
  const at = clean.from[range.start] ?? clean.original.length;
  return { start: at, end: at };
}

/** The range of the guard's text that came from any part of a range of `original`. */
export function toGuardText({ from, to }: Pick<CleanEmail, "from" | "to">, range: Range): Range {
  return {
    start: firstIndex(to, (place) => place > range.start),
    end: firstIndex(from, (place) => place >= range.end),
  };
}

/** The range without the white space at its ends; an empty one when it holds nothing else. */
export function trimRange(text: string, { start, end }: Range): Range {
  const words = text.slice(start, end);
  const first = end - words.trimStart().length;
  return { start: first, end: first + words.trim().length };
}

/** The lowest index whose place passes, or the length. Places never fall, so all after it pass, too. */
function firstIndex(places: readonly number[], passes: (place: number) => boolean): number {
  let low = 0;
  let high = places.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (passes(places[middle])) high = middle;
    else low = middle + 1;
  }
  return low;
}

/** In order, with ranges that meet or overlap made one. */
function merge(hidden: HiddenText[]): HiddenText[] {
  const merged: HiddenText[] = [];
  for (const { range, how } of hidden.toSorted((a, b) => a.range.start - b.range.start)) {
    const last = merged[merged.length - 1];
    if (last && range.start <= last.range.end) {
      last.range.end = Math.max(last.range.end, range.end);
      last.how = bothWays(last.how, how);
    } else {
      merged.push({ range: { ...range }, how });
    }
  }
  return merged;
}
