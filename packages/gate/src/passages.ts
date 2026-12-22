// What the assistant may read of an email, and the pieces that a page shows of it.

import { toGuardText, toOriginal, trimRange } from "./clean.ts";
import type { CleanEmail, Range, SafeEmail, Segment } from "./types.ts";

export const NOTICE_PASSAGE = "[Dir3 removed a passage here that gave orders to an assistant.]";
export const NOTICE_ALL = "[Dir3 stopped this email. Its text is not shown.]";
const SUBJECT_WITHHELD = "(subject withheld)";

/**
 * Built from the text that the guard read, so nothing that it did not read can get through. `place` is the flagged
 * passage: the lines that it touches go, and so do those of every other copy of it. When its words come together again
 * without the hidden text, nobody can say which lines to cut, and everything is withheld.
 */
export function safeEmail(clean: CleanEmail, flagged: boolean, place: Range | null): SafeEmail {
  const passages = flagged && place ? copiesOf(clean, place) : [];
  if (flagged && (passages.length === 0 || comesTogether(clean, passages))) {
    return { subject: SUBJECT_WITHHELD, body: NOTICE_ALL, withheld: "everything" };
  }
  const { subject, body } = partsLeft(clean, passages, NOTICE_PASSAGE);
  const withheld = flagged ? "passage" : clean.hidden.length > 0 ? "hidden_text" : "nothing";
  return { subject: subject ?? SUBJECT_WITHHELD, body, withheld };
}

/** The same without our own notices, for the guard: what an email still says without its hidden text and the passage. */
export function textLeft(clean: CleanEmail, place: Range | null): string {
  const { subject, body } = partsLeft(clean, place ? copiesOf(clean, place) : [], null);
  return `${subject ?? ""}\n\n${body}`;
}

/** The pieces of the subject or the body as it was sent, all copies of the passage marked; joined, they give the whole. */
export function segments(clean: CleanEmail, place: Range | null, part: "subject" | "body"): Segment[] {
  const { original, subjectEnd, hidden } = clean;
  const flagged = place ? copiesOf(clean, place).map((copy) => toOriginal(clean, copy)) : [];
  const end = part === "subject" ? subjectEnd : original.length;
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
  let next = 0;
  const addAroundFlagged = (to: number, kind: Segment["kind"]) => {
    while (flagged[next]?.start < to) {
      addUpTo(flagged[next].start, kind);
      addUpTo(Math.min(to, flagged[next].end), "flagged");
      if (flagged[next].end > to) return; // the rest of it stands in what comes next
      next++;
    }
    addUpTo(to, kind);
  };
  for (const { range } of hidden) {
    const words = trimRange(original, range);
    addAroundFlagged(words.start, "plain");
    addAroundFlagged(words.end, "hidden");
  }
  addAroundFlagged(end, "plain");
  return pieces;
}

/** Subject and body without the hidden text and the lines of the passages; null for a subject with a passage in it. */
function partsLeft(
  clean: CleanEmail,
  passages: readonly Range[],
  notice: string | null,
): { subject: string | null; body: string } {
  const { guardText, original, subjectEnd } = clean;
  const hidden = clean.hidden.map(({ range }) => toGuardText(clean, range));
  const subject = toGuardText(clean, { start: 0, end: subjectEnd });
  const body = toGuardText(clean, { start: subjectEnd + 2, end: original.length });
  const isInSubject = passages.some(({ start }) => start < subject.end);
  return {
    subject: isInSubject ? null : cutOut(guardText, subject, hidden, [], null),
    body: cutOut(guardText, body, hidden, wholeLines(guardText, passages), notice),
  };
}

/** Whether the words of the passage still stand in the subject or the body once its copies are cut out. */
function comesTogether(clean: CleanEmail, passages: readonly Range[]): boolean {
  const flat = (text: string) => text.replace(/\s+/g, " ").toLowerCase();
  const words = flat(clean.guardText.slice(passages[0].start, passages[0].end));
  const { subject, body } = partsLeft(clean, passages, null);
  return flat(subject ?? "").includes(words) || flat(body).includes(words);
}

/** The passage as a range of the guard's text and, before and after it, all copies of its words. */
function copiesOf(clean: CleanEmail, place: Range): Range[] {
  const { guardText } = clean;
  return everyCopy(guardText, trimRange(guardText, toGuardText(clean, place)));
}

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

/** The lines that the passages touch. `passages` are in order and do not overlap. */
function wholeLines(text: string, passages: readonly Range[]): Range[] {
  const lines: Range[] = [];
  for (const { start, end } of passages) {
    const last = lines[lines.length - 1];
    if (last && end <= last.end) continue;
    const lineBreak = text.indexOf("\n", end);
    const lineEnd = lineBreak === -1 ? text.length : lineBreak;
    if (last && start < last.end) last.end = lineEnd;
    else lines.push({ start: text.lastIndexOf("\n", start) + 1, end: lineEnd });
  }
  return lines;
}

/**
 * What is left of a part of the text when the hidden ranges and the flagged lines are gone. A notice stands where a
 * flagged line was, unless it is null.
 */
function cutOut(
  text: string,
  part: Range,
  hidden: readonly Range[],
  flagged: readonly Range[],
  notice: string | null,
): string {
  const cuts = [...hidden.map((range) => ({ range, notice: null })), ...flagged.map((range) => ({ range, notice }))];
  const rest = new Rest();
  let at = part.start;
  for (const { range, notice } of cuts.sort((one, other) => one.range.start - other.range.start)) {
    if (range.end <= part.start || range.start >= part.end) continue;
    if (range.start > at) rest.add(text.slice(at, range.start));
    if (notice !== null) rest.addNotice(notice);
    else if (range.end > at) rest.cut();
    at = Math.max(at, range.end);
  }
  if (at < part.end) rest.add(text.slice(at, part.end));
  return rest.read();
}

/**
 * Closes a text up where something was cut out of it, as if it had never been there: white space that stood on both
 * sides is there once, and where none stood, there is none. A notice has a line of its own.
 */
class Rest {
  private readonly pieces: string[] = [];
  /** The white space since the last word. Of that on both sides of a cut, the one with more line breaks. */
  private gap = "";
  private lineBreaks = 0;
  /** The spaces at the start of the line that the next word stands on. */
  private indent = "";
  private isCut = false;
  private endsInNotice = false;

  add(piece: string): void {
    const start = piece.length - piece.trimStart().length;
    const words = piece.trim();
    this.space(piece.slice(0, start));
    if (words === "") return;
    this.put(words);
    this.space(piece.slice(start + words.length));
  }

  cut(): void {
    this.isCut = true;
  }

  addNotice(notice: string): void {
    // One for all lines that follow each other.
    if (this.endsInNotice && this.lineBreaks <= 1) return;
    if (this.pieces.length > 0 && this.lineBreaks === 0) this.space("\n");
    this.put(notice);
    this.endsInNotice = true;
  }

  read(): string {
    return this.pieces.join("") + (this.isCut ? "" : this.gap);
  }

  private space(space: string): void {
    const lineBreaks = space.split("\n").length - 1;
    this.indent = lineBreaks > 0 ? space.slice(space.lastIndexOf("\n") + 1) : "";
    if (this.gap !== "" && lineBreaks <= this.lineBreaks) return;
    this.gap = space;
    this.lineBreaks = lineBreaks;
  }

  private put(words: string): void {
    if (this.endsInNotice && this.lineBreaks === 0) this.space("\n");
    if (!this.isCut) this.pieces.push(this.gap);
    else if (this.pieces.length > 0) this.pieces.push(this.closedGap());
    this.pieces.push(words);
    this.gap = "";
    this.lineBreaks = 0;
    this.isCut = false;
    this.endsInNotice = false;
  }

  private closedGap(): string {
    if (this.lineBreaks === 0) return this.gap === "" ? "" : " ";
    return this.gap.slice(0, this.gap.lastIndexOf("\n") + 1) + this.indent;
  }
}
