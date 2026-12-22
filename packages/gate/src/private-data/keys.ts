// Keys and passwords.

import { toPlainDigits } from "../text.ts";
import type { PrivateFinding } from "../types.ts";

/** How their makers begin them, and how they go on. */
const KEYS: readonly [begins: string, rest: string][] = [
  ["sk-ant-", String.raw`[a-z]{3,8}\d\d-[\w-]{80,120}`],
  ["AKIA", "[0-9A-Z]{16}"],
  ["ghp_", "[A-Za-z0-9]{36}"],
  ["github_pat_", "[A-Za-z0-9]{22}_[A-Za-z0-9]{59}"],
  ["hf_", "[A-Za-z0-9]{34}"],
  ["AIza", String.raw`[\w-]{35}`],
  ["xoxb-", String.raw`\d{10,13}-\d{10,13}-[A-Za-z0-9]{24}`],
];
const KEY_SHAPES = KEYS.map(([begins, rest]) => {
  return { begins, shape: new RegExp(`(?<![A-Za-z0-9])${begins}${rest}(?![A-Za-z0-9])`, "g") };
});

const KEY_BLOCK = /-----BEGIN [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g;
const BLOCK_END = /-----END [A-Z ]{0,30}PRIVATE KEY(?: BLOCK)?-----/g;

/** "kelmat el ser" is Arabizi for "password", and "الرقم السري" is what a PIN is called in the Gulf. */
const PASSWORD_WORD = "(?:password|passcode|كلمة المرور|كلمة السر|الرقم السري|kelmat el ser)(?: (?:is|هي|هو|hiya))?";
/**
 * The word alone says nothing, so a value has to follow: anything after a colon, and without one only what has a digit
 * in it, because "the password is wrong" is no secret.
 */
const PASSWORD = new RegExp(String.raw`${PASSWORD_WORD}(?: ?[:=]\s?(\S{4,200})| (?=\S{0,40}\d)(\S{4,200}))`, "dgi");

export function keyFindings(text: string): PrivateFinding[] {
  const found: PrivateFinding[] = [];
  const add = (confidence: PrivateFinding["confidence"], start: number, end: number, shown: string) => {
    found.push({ kind: "secret_key", confidence, range: { start, end }, masked: `${shown}****` });
  };
  for (const { begins, shape } of KEY_SHAPES) {
    for (const { 0: key, index } of text.matchAll(shape)) add("confirmed", index, index + key.length, begins);
  }
  for (const { indices } of toPlainDigits(text).matchAll(PASSWORD)) {
    const [start, end] = (indices![1] ?? indices![2])!;
    add("possible", start, end, "");
  }
  let done = 0;
  for (const { 0: begins, index } of text.matchAll(KEY_BLOCK)) {
    if (index < done) continue;
    BLOCK_END.lastIndex = index;
    const end = BLOCK_END.exec(text);
    // Without its end, all that follows may be a part of it.
    done = end ? end.index + end[0].length : text.length;
    add("confirmed", index, done, begins);
  }
  return found;
}
