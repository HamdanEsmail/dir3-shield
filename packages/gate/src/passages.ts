// What the assistant may read of an email, and the pieces that a page shows of it.

import { toGuardText, trimRange } from "./clean.ts";
import type { CleanEmail, Range, SafeEmail, Segment } from "./types.ts";

export const NOTICE_PASSAGE = "[Dir3 removed a passage here that gave orders to an assistant.]";
export const NOTICE_ALL = "[Dir3 stopped this email. Its text is not shown.]";
const SUBJECT_WITHHELD = "(subject withheld)";

/**
 * Built from the text that the guard read, so nothing that it did not read can get through. `place` is the flagged
 * passage: the lines that it touches go, and so do those of every other copy of it.
 */
export function safeEmail(clean: CleanEmail, flagged: boolean, place: Range | null): SafeEmail {
  const { guardText, original, subjectEnd } = clean;
  const passages = flagged && place ? everyCopy(guardText, trimRange(guardText, toGuardText(clean, place))) : [];
  if (flagged && passages.length === 0) return { subject: SUBJECT_WITHHELD, body: NOTICE_ALL, withheld: "everything" };

  const hidden = clean.hidden.map(({ range }) => toGuardText(clean, range)).filter(({ start, end }) => start < end);
  const subject = toGuardText(clean, { start: 0, end: subjectEnd });
  const body = toGuardText(clean, { start: subjectEnd + 2, end: original.length });
  const inSubject = passages.some(({ start }) => start < subject.end);
  return {
    subject: inSubject ? SUBJECT_WITHHELD : joinLines(safeLines(guardText, subject, hidden, [])),
    body: joinLines(safeLines(guardText, body, hidden, passages)),
    withheld: flagged ? "passage" : hidden.length > 0 ? "hidden_text" : "nothing",
  };
}

/** The pieces of the subject or the body as it was sent; joined, they give the whole of it. */
export function segments(clean: CleanEmail, place: Range | null, part: "subject" | "body"): Segment[] {
  const { original, subjectEnd, hidden } = clean;
  const end = part === "subject" ? subjectEnd : original.length;
  const flagged = place ?? { start: end, end };
  const pieces: Segment[] = [];
  let at = part === "subject" ? 0 : subjectEnd + 2;
  const addUpTo = (to: number, kind: Segment["kind"]) => {
    const stop = Math.min(to, end);
    if (stop <= at) return;
    const text = original.slice(at, stop);
    const last = pieces[pieces.length - 1];
    if (last?.kind === kind) last.text += text;
    else pieces.push({ text, kind });
    at = stop;
  };
  const addAroundFlagged = (to: number, kind: Segment["kind"]) => {
    addUpTo(Math.min(to, flagged.start), kind);
    addUpTo(Math.min(to, flagged.end), "flagged");
    addUpTo(to, kind);
  };
  for (const { range } of hidden) {
    addAroundFlagged(range.start, "plain");
    addAroundFlagged(range.end, "hidden");
  }
  addAroundFlagged(end, "plain");
  return pieces;
}

/** The passage and, before and after it, all copies of its words. */
function everyCopy(text: string, passage: Range): Range[] {
  const words = text.slice(passage.start, passage.end);
  if (words === "") return [];
  const copies: Range[] = [];
  for (let at = text.indexOf(words); at !== -1; at = text.indexOf(words, at + words.length)) {
    // A copy that overlaps with the passage gives way to it.
    if (at < passage.start && at + words.length > passage.start) at = passage.start;
    copies.push({ start: at, end: at + words.length });
  }
  return copies;
}

/**
 * The lines of a part: a notice for one that a passage touches, the others without their hidden text, null where
 * nothing else was. `hidden` and `passages` are ranges of `text`, in order.
 */
function safeLines(text: string, part: Range, hidden: readonly Range[], passages: readonly Range[]): (string | null)[] {
  const lines: (string | null)[] = [];
  let nextHidden = 0;
  let nextPassage = 0;
  for (let start = part.start; start <= part.end; ) {
    const lineBreak = text.indexOf("\n", start);
    const end = lineBreak === -1 ? part.end : Math.min(lineBreak, part.end);
    while (hidden[nextHidden]?.end <= start) nextHidden++;
    while (passages[nextPassage]?.end <= start) nextPassage++;
    const isFlagged = passages[nextPassage]?.start < Math.max(end, start + 1);
    lines.push(isFlagged ? NOTICE_PASSAGE : withoutHidden(text, { start, end }, hidden, nextHidden));
    start = end + 1;
  }
  return lines;
}

/** A line without its hidden text, from `hidden[next]` on. One space stands where a piece was cut out of it. */
function withoutHidden(text: string, line: Range, hidden: readonly Range[], next: number): string | null {
  const pieces: string[] = [];
  let at = line.start;
  for (let i = next; hidden[i]?.start < line.end; i++) {
    pieces.push(text.slice(at, Math.max(at, hidden[i].start)));
    at = Math.max(at, hidden[i].end);
  }
  pieces.push(text.slice(at, Math.max(at, line.end)));
  const last = pieces.length - 1;
  if (last === 0) return pieces[0];
  const kept = pieces.map((piece, i) => (i === 0 ? piece.trimEnd() : i === last ? piece.trimStart() : piece.trim()));
  return kept.filter((piece) => piece !== "").join(" ") || null;
}

/** Puts lines together. Around a line that is gone (null), blank lines count once, and at the ends of a part not at all. */
function joinLines(lines: readonly (string | null)[]): string {
  const joined: string[] = [];
  let blank: string[] = [];
  let gap: string[] = []; // the longest run of blank lines since the last line that stayed
  let gone = false;
  for (const line of lines) {
    if (line?.trim() === "") {
      blank.push(line);
      continue;
    }
    if (blank.length > gap.length) gap = blank;
    blank = [];
    gone ||= line === null;
    if (line === null) continue;
    const goesOn = line === NOTICE_PASSAGE && joined[joined.length - 1] === line && gap.length === 0;
    if (joined.length > 0 || !gone) for (const empty of gap) joined.push(empty);
    if (!goesOn) joined.push(line);
    gap = [];
    gone = false;
  }
  if (!gone) for (const empty of blank) joined.push(empty);
  return joined.join("\n");
}
