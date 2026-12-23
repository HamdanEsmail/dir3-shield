// Numbers that must not leave by accident. Their shape says what they may be, and the check digit, where there is one,
// says whether they are.

import { toPlainDigits } from "../text.ts";
import type { PrivateFinding, PrivateKind } from "../types.ts";

/** Digits side by side. */
interface Group {
  start: number;
  end: number;
  digits: string;
  /** Only a separator stands between them and the group before. */
  joined: boolean;
  /** A decimal point stands before them, or the point of a numbered list. */
  behindPoint: boolean;
}

/**
 * What people put between the groups of a number: spaces, dashes, one line break, and marks that no screen shows. An
 * empty line ends a number. A dot, a slash or an underscore does it, too, when it stands alone.
 */
const SEPARATOR = String.raw`(?:[\s\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\u2010-\u2015\u2212-]{0,4})`;
const BETWEEN = new RegExp(`^(?!.*\\n.*\\n)(?:${SEPARATOR}|[./_\u066B])$`, "s");
/** Of what stands before a number, this belongs to it. */
const COUNTRY = new RegExp(`AE${SEPARATOR}$`, "i");

/** The digits after the letters of an IBAN. No other number here is as long. The shortest is a mobile's. */
const IBAN_DIGITS = 21;
const MOBILE_DIGITS = 10;
const EMIRATES_ID = /^784\d{12}$/;
const MOBILE = /^(?:(?:00)?971|0)5\d{8}$/;
/**
 * By how each issuer's numbers begin, and how long they are. Of thirteen digits there is none: the cards that had them
 * are long gone, and thirteen digits that begin with a 4 are the barcode of a product.
 */
const CARD = new RegExp(
  "^(?:4\\d{15}(?:\\d{3})?|(?:5[1-5]\\d\\d|222[1-9]|22[3-9]\\d|2[3-6]\\d\\d|27[01]\\d|2720)\\d{12}|3[47]\\d{13}" +
    "|(?:6011|64[4-9]\\d|65\\d\\d|35\\d\\d)\\d{12}|62\\d{14,17})$",
);

/** The lengths of the groups in which cards are printed, or all in one piece. Parcel numbers come in others. */
const PRINTED = /^(?:1[5-9]|4-6-5|4-4-4-4(?:-[1-3])?)$/;

/** Every number that has the shape of one of the kinds. They may overlap. */
export function numberFindings(text: string): PrivateFinding[] {
  const groups = groupsOf(text);
  return groups.flatMap((group, first) => {
    const before = text.slice(Math.max(0, group.start - 6), group.start);
    const country = COUNTRY.exec(before)?.[0].length ?? 0;
    const findings: PrivateFinding[] = [];
    let digits = "";
    // A number begins and ends where a group does: a part of a longer row of digits is not a number of its own.
    for (let last = first; last < groups.length && (last === first || groups[last].joined); last++) {
      digits += groups[last].digits;
      if (digits.length > IBAN_DIGITS) break;
      if (digits.length < MOBILE_DIGITS) continue;
      // In one piece behind a point they are a fraction, however much it looks like a card.
      if (last === first && group.behindPoint) continue;
      const { end } = groups[last];
      const add = (kind: PrivateKind, proved: boolean, { start = group.start, kept = 0 } = {}) => {
        const masked = mask(text.slice(start, end), kept);
        findings.push({ kind, confidence: proved ? "confirmed" : "possible", range: { start, end }, masked });
      };
      if (country > 0 && digits.length === IBAN_DIGITS)
        add("uae_iban", ibanValid(`AE${digits}`), { start: group.start - country });
      if (EMIRATES_ID.test(digits)) add("emirates_id", luhnValid(digits), { kept: 3 });
      if (CARD.test(digits)) {
        const lengths = groups.slice(first, last + 1).map(({ digits }) => digits.length);
        add("payment_card", luhnValid(digits) && PRINTED.test(lengths.join("-")));
      }
      // It has no check digit. What stands before its last nine digits is the country's code or a zero. A date and an
      // hour can have the same digits: 05/01/2027 12:30.
      if (MOBILE.test(digits) && !text.slice(group.start, end).includes("/"))
        add("uae_mobile", false, { start: group.start - (before.endsWith("+") ? 1 : 0), kept: digits.length - 9 });
    }
    return findings;
  });
}

function groupsOf(text: string): Group[] {
  const groups: Group[] = [];
  const plain = toPlainDigits(text);
  for (const { 0: digits, index: start } of plain.matchAll(/\d+/g)) {
    const behindPoint = /\d[.\u066B]$/.test(plain.slice(Math.max(0, start - 2), start));
    const before = groups.at(-1);
    const joined = before !== undefined && start - before.end <= 4 && BETWEEN.test(text.slice(before.end, start));
    groups.push({ start, end: start + digits.length, digits, joined, behindPoint });
  }
  return groups;
}

/** The number with a star for each digit but the `kept` ones at its start and the last two, in the writer's digits. */
function mask(shown: string, kept: number): string {
  const digits = /[\d\u0660-\u0669\u06F0-\u06F9]/g;
  const last = (shown.match(digits)?.length ?? 0) - 2;
  let n = 0;
  return shown.replace(digits, (digit) => (n++ < kept || n > last ? digit : "*"));
}

export function luhnValid(digits: string): boolean {
  const sum = [...digits].reverse().reduce((sum, digit, i) => {
    const value = Number(digit) * (i % 2 === 0 ? 1 : 2);
    return sum + (value > 9 ? value - 9 : value);
  }, 0);
  return digits !== "" && sum % 10 === 0;
}

/** By the rule of ISO 13616: the country's part goes to the end, letters count from A = 10, and 1 is left of 97. */
export function ibanValid(iban: string): boolean {
  const turned = iban.slice(4) + iban.slice(0, 4);
  const numbers = turned.replace(/[A-Z]/g, (letter) => String(letter.charCodeAt(0) - 55));
  return [...numbers].reduce((rest, digit) => (rest * 10 + Number(digit)) % 97, 0) === 1;
}
