// Turns a text into what a person reads in it: characters that cannot be seen go, text written in tag characters
// becomes readable, odd letter shapes become plain ones. Every unit of the result keeps the place it came from.

import type { HiddenText, Repair } from "./types.ts";

export interface CleanText {
  text: string;
  /** `text[i]` came from `slice(from[i], to[i])` of the text that was given. */
  from: number[];
  to: number[];
  /** Ranges of the text that was given. */
  hidden: HiddenText[];
  /** How many characters each repair changed or took out. */
  repairs: Partial<Record<Repair, number>>;
}

type Traced = Pick<CleanText, "text" | "from" | "to">;
type Count = (repair: Repair, characters: number) => void;

const LINE_BREAK = /\r\n?|\u0085/g;
const ARABIC_DIGITS = /[\u0660-\u0669\u06F0-\u06F9]+/g;

/**
 * The rules run in this order because each one needs the one before it: tag characters stand side by side only when
 * nothing invisible is left between them, some letter forms (U+FE77) are a tatweel with its mark, a word counts as
 * Latin only once its letters are plain, and a look-alike is joined with its marks as the Latin letter it became.
 */
export function cleanText(text: string): CleanText {
  const hidden: HiddenText[] = [];
  const repairs: Partial<Record<Repair, number>> = {};
  const count: Count = (repair, characters) => {
    repairs[repair] = (repairs[repair] ?? 0) + characters;
  };
  let traced = trace(text);
  traced = rewrite(traced, LINE_BREAK, () => "\n");
  traced = withoutInvisible(traced, count);
  traced = withReadableTags(traced, count, hidden);
  traced = withPlainForms(traced, count);
  traced = withoutStretches(traced, count);
  traced = rewrite(traced, ARABIC_DIGITS, (found) => {
    count("arabic_digits", found.length);
    return toPlainDigits(found);
  });
  traced = withoutLookAlikes(traced, count);
  traced = withJoinedMarks(traced, count);
  return { ...traced, hidden, repairs };
}

/** Arabic and Persian digits as 0-9, in a text of the same length. */
export function toPlainDigits(text: string): string {
  return text.replace(ARABIC_DIGITS, (digits) => {
    return [...digits].map((digit) => String(digit.charCodeAt(0) & 0xf)).join("");
  });
}

export function plainLineBreaks(text: string): string {
  return text.replace(LINE_BREAK, "\n");
}

/** Both halves of a character outside the BMP get the place of the whole character, so nothing can cut it in two. */
function trace(text: string): Traced {
  const from: number[] = [];
  const to: number[] = [];
  for (const character of text) {
    const start = from.length;
    for (let i = 0; i < character.length; i++) {
      from.push(start);
      to.push(start + character.length);
    }
  }
  return { text, from, to };
}

/**
 * Puts `replace(found, at)` in the place of every match. When the length stays the same, each unit keeps its own
 * place; otherwise all the new units came from the whole match.
 */
function rewrite(traced: Traced, pattern: RegExp, replace: (found: string, at: number) => string): Traced {
  const { text } = traced;
  const pieces: string[] = [];
  const from: number[] = [];
  const to: number[] = [];
  let done = 0;
  const keepUpTo = (end: number) => {
    pieces.push(text.slice(done, end));
    for (let i = done; i < end; i++) {
      from.push(traced.from[i]);
      to.push(traced.to[i]);
    }
  };
  for (const match of text.matchAll(pattern)) {
    const at = match.index;
    const found = match[0];
    const put = replace(found, at);
    if (put === found) continue;
    keepUpTo(at);
    pieces.push(put);
    done = at + found.length;
    for (let i = 0; i < put.length; i++) {
      from.push(traced.from[put.length === found.length ? at + i : at]);
      to.push(traced.to[put.length === found.length ? at + i : done - 1]);
    }
  }
  if (done === 0) return traced;
  keepUpTo(text.length);
  return { text: pieces.join(""), from, to };
}

/**
 * What Unicode leaves undrawn, in runs of one kind: selectors, direction controls, all the rest. With the rest go the
 * control characters, but for tabs and line breaks: no person types them, and a terminal obeys them. The first 128 tag
 * characters have rules of their own below. No run in this file is without an upper bound: the search for one of
 * millions of characters would overflow the stack.
 */
const INVISIBLE =
  /[\uFE00-\uFE0F\u{E0100}-\u{E01EF}]{1,9999}|[\u202A-\u202E\u2066-\u2069]{1,9999}|(?:(?![\uFE00-\uFE0F\u{E0100}-\u{E01EF}\u202A-\u202E\u2066-\u2069\u{E0000}-\u{E007F}\t\n\f\r])[\p{Default_Ignorable_Code_Point}\p{Cc}]){1,9999}/gu;
const BIDI_CONTROL = /[\u202A-\u202E\u2066-\u2069]/;
const AFTER_EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}]\uFE0F?$/u;
const EMOJI_NEXT = /^\p{Extended_Pictographic}/u;
const KEYCAP = /^[0-9#*]\uFE0F\u20E3$/;

/** Whether there is nothing in a text to see: only white space and characters that are never drawn. */
export function isBlank(text: string): boolean {
  return text.replace(INVISIBLE, "").replace(TAG_WITHOUT_SIGN, "").trim() === "";
}

function withoutInvisible(traced: Traced, count: Count): Traced {
  return rewrite(traced, INVISIBLE, (found, at) => {
    if (isInEmoji(traced.text, found, at)) return found;
    count(BIDI_CONTROL.test(found) ? "bidi_controls" : "invisible_characters", [...found].length);
    return "";
  });
}

/** Whether an emoji needs these characters: one joiner between two of them, or one selector behind it. */
function isInEmoji(text: string, found: string, at: number): boolean {
  const afterEmoji = AFTER_EMOJI.test(text.slice(Math.max(0, at - 3), at));
  if (found === "\u200D") return afterEmoji && EMOJI_NEXT.test(text.slice(at + 1, at + 3));
  return /^[\uFE0E\uFE0F]$/.test(found) && (afterEmoji || KEYCAP.test(text.slice(Math.max(0, at - 1), at + 2)));
}

/** Tag characters and, as a group, the flags that are made with them: those of England, Scotland and Wales. */
const TAGS_OR_FLAG =
  /(\u{1F3F4}\u{E0067}\u{E0062}(?:\u{E0065}\u{E006E}\u{E0067}|\u{E0073}\u{E0063}\u{E0074}|\u{E0077}\u{E006C}\u{E0073})\u{E007F})|[\u{E0000}-\u{E007F}]{1,9999}/gu;

/**
 * A text without the characters that no screen shows, but for those that an emoji is made with. Those that only change
 * how the signs around them look go as well: direction marks, and joiners between Persian letters.
 */
export function withoutUnseen(text: string): string {
  return text
    .replace(TAGS_OR_FLAG, "$1")
    .replace(INVISIBLE, (found, at, whole) => (isInEmoji(whole, found, at) ? found : ""));
}

/** A black flag, the short code of a region in tag characters, and the sign that ends it. */
const REGION_FLAG = /\u{1F3F4}[\u{E0030}-\u{E0039}\u{E0061}-\u{E007A}]{3,6}\u{E007F}/gu;
const TAG_RUN = /[\u{E0000}-\u{E007F}]{1,9999}/gu;
const TAG_LETTER = /[\u{E0020}-\u{E007E}]/gu;
const TAG_WITHOUT_LETTER = /[\u{E0000}-\u{E001F}\u{E007F}]/gu;
/** Those of which a word has at least one. The others are only space between words. */
const TAG_WITHOUT_SIGN = /[\u{E0000}-\u{E0020}\u{E007F}]/gu;

function withReadableTags(traced: Traced, count: Count, hidden: HiddenText[]): Traced {
  const drop = (found: string) => {
    count("invisible_characters", found.length / 2); // each takes two units
    return "";
  };
  traced = rewrite(traced, REGION_FLAG, () => "\u{1F3F4}");
  traced = rewrite(traced, TAG_RUN, (run) => (isBlank(run) ? drop(run) : run));
  traced = rewrite(traced, TAG_WITHOUT_LETTER, drop);
  const { text, from, to } = traced;
  const isTag = (at: number) => {
    const code = text.codePointAt(at) ?? 0;
    return code >= 0xe0020 && code <= 0xe007e;
  };
  return rewrite(traced, TAG_LETTER, (found, at) => {
    const end = at + found.length;
    const letter = String.fromCharCode((found.codePointAt(0) ?? 0) - 0xe0000);
    const goesOn = isTag(at - 2);
    if (goesOn) hidden[hidden.length - 1].range.end = to[at];
    else hidden.push({ range: { start: from[at], end: to[at] }, how: ["tag_characters"] });
    count("tag_characters", 1);
    // Set apart from the words around it, so that a hidden word never becomes part of a visible one.
    const apart = (neighbour: string | undefined) => neighbour !== undefined && /\S/.test(neighbour) && letter !== " ";
    const before = !goesOn && apart(text[at - 1]) ? " " : "";
    const after = !isTag(end) && apart(text[end]) ? " " : "";
    return before + letter + after;
  });
}

/** Arabic letters as they look inside a word, full-width signs, and the alphabets for formulas. */
const LETTER_FORM = /[\uFB50-\uFDFF\uFE70-\uFEFC\uFF01-\uFF5E\u{1D400}-\u{1D7FF}]/gu;
/** Signs among which there are raised, lowered, circled and squared letters, and the rest of those alphabets. */
const LETTER_SIGN =
  /(?!\p{Extended_Pictographic})[\u02B0-\u02E4\u1D2C-\u1D6A\u1D9B-\u1DBF\u2071\u207F\u2090-\u209C\u2100-\u214F\u2160-\u217F\u24B6-\u24E9\u{1F130}-\u{1F149}]/gu;

function withPlainForms(traced: Traced, count: Count): Traced {
  const toPlain = (isWanted: RegExp) => (found: string) => {
    const plain = found.normalize("NFKC");
    if (plain === found || !isWanted.test(plain)) return found;
    count("letter_forms", 1);
    return plain;
  };
  // "½", "™" and the like stay: a sign becomes a letter only when it is one.
  return rewrite(rewrite(traced, LETTER_FORM, toPlain(/./)), LETTER_SIGN, toPlain(/^[a-z]$/i));
}

const STRETCH = /\u0640[\u0640\p{M}]{0,9999}/gu;
const MARK = /\p{M}/u;
const ARABIC_LETTER = /(?=\p{Script=Arabic})\p{L}/u;

/** One tatweel stays where the letters end ("الـ meeting"), or where it stands alone; inside a word all go. */
function withoutStretches(traced: Traced, count: Count): Traced {
  const { text } = traced;
  return rewrite(traced, STRETCH, (found, at) => {
    const marks = found.replaceAll("\u0640", "");
    const tatweels = found.length - marks.length;
    let before = at;
    while (before > 0 && MARK.test(text[before - 1])) before--;
    const afterLetter = before > 0 && ARABIC_LETTER.test(text[before - 1]);
    const letterNext = ARABIC_LETTER.test(text[at + found.length] ?? "");
    const stays = (afterLetter ? !letterNext : tatweels === 1) ? 1 : 0;
    if (tatweels === stays) return found;
    count("stretched_letters", tatweels - stays);
    return "\u0640".repeat(stays) + marks;
  });
}

// Cyrillic small letters, Cyrillic capitals, Greek letters; below them the Latin letters they look like.
const LOOK_ALIKES =
  "\u0430\u0435\u043E\u0440\u0441\u0443\u0445\u0456\u0458\u0455" +
  "\u0410\u0412\u0415\u041A\u041C\u041D\u041E\u0420\u0421\u0422\u0425" +
  "\u0391\u0392\u0395\u0396\u0397\u0399\u039A\u039C\u039D\u039F\u03A1\u03A4\u03A5\u03A7\u03BF";
const LATIN_LETTERS = "aeopcyxijs" + "ABEKMHOPCTX" + "ABEZHIKMNOPTYXo";
const LOOK_ALIKE = new RegExp(`[${LOOK_ALIKES}]`, "g");
const LATIN_LETTER = /\p{Script=Latin}/u;
/** Digits belong to a word: Arabizi writes 7, 3 and 9 as letters. */
const WORD = /[\p{L}\p{M}\p{N}]{1,9999}/gu;

function withoutLookAlikes(traced: Traced, count: Count): Traced {
  return rewrite(traced, WORD, (word) => {
    if (!LATIN_LETTER.test(word)) return word;
    return word.replace(LOOK_ALIKE, (letter) => {
      count("look_alike_letters", 1);
      return LATIN_LETTERS[LOOK_ALIKES.indexOf(letter)];
    });
  });
}

/**
 * A letter with its marks, or a letter alone where one letter can stand for another (U+212A for K). No writing puts
 * more than 30 marks on a letter, and to put longer runs of marks in order takes minutes.
 */
const LETTER_WITH_MARKS = /\p{L}\p{M}{1,30}|(?![\0-\u06FF])\p{L}/gu;

/** Marks that join with no letter stay as they were typed: in another order they look the same. */
function withJoinedMarks(traced: Traced, count: Count): Traced {
  return rewrite(traced, LETTER_WITH_MARKS, (found) => {
    const joined = found.normalize("NFC");
    if (joined.length === found.length && joined[0] === found[0]) return found;
    count("letter_forms", 1);
    return joined;
  });
}
