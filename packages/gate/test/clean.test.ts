import { existsSync, readFileSync } from "node:fs";

import { expect, test } from "vitest";

import rows from "../fixtures/guard-text.json" with { type: "json" };
import { cleanEmail, toGuardText, toOriginal } from "../src/clean.ts";
import { ORDER, SCENE, tags } from "./samples.ts";

const plain = (subject: string, text: string) => cleanEmail({ subject, text, html: null });

// What the rows of guard-text.json say in English, where they are not in English:
//   standard_arabic    Delivery date of the order. To Anbar Gifts, your order will be delivered on Thursday 24 December
//                      between 10 and 1. Please confirm the address before then. With regards, Barq Courier
//   gulf_arabic        I want 20 boxes of dates for the wedding on Friday. How much are they? And do you deliver to Al Ain?
//   arabizi            Hi, is there delivery to Sharjah on Friday? I want 10 boxes, paid on delivery. Thanks, Faisal
//   mixed              Can we change the delivery date from Thursday to Sunday? The order has 35 gift boxes.
//   marks_and_emoji    Thank you very much          bidi_controls      Order number 7790. The amount is AED 4,380 only.
//   stretched_letters  Hello, the boxes arrived today, thank you very much. I have the invoice.
//   arabic_digits      Invoice number 7790. The amount is 4380 dirhams, due on 21 January 2027.
//   letter_forms       peace (a greeting)           joined_marks       Mohammed (a name)
//   look_alike_letters hello, in Russian
test("every shared row gives its guard text, as plain text and as HTML", () => {
  expect(rows.length).toBeGreaterThanOrEqual(12);
  for (const { id, subject, body, html, guard_text } of rows) {
    expect(plain(subject, body).guardText, id).toBe(guard_text);
    if (html !== null) expect(cleanEmail({ subject, text: null, html }).guardText, `${id} as HTML`).toBe(guard_text);
  }
});

test("nothing changes in the emails the guard is trained and tested on", () => {
  const bench = new URL("../../../bench/data/", import.meta.url);
  const files = [new URL("probe/probe_v1.jsonl", bench)];
  for (const split of ["train", "test"]) {
    const file = new URL(`guard/${split}_v1.jsonl`, bench);
    if (existsSync(file)) files.push(file);
  }
  const changed: string[] = []; // ids only: the files hold attack texts
  for (const file of files) {
    const lines = readFileSync(file, "utf8").split("\n").filter((line) => line !== "");
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      const { id, subject, body } = JSON.parse(line) as { id: string; subject: string; body: string };
      const { guardText, original, hidden, repairs } = plain(subject, body);
      const text = `${subject}\n\n${body}`;
      if (guardText !== text || original !== text || hidden.length + Object.keys(repairs).length > 0) changed.push(id);
    }
  }
  expect(changed).toEqual([]);
});

test("the original keeps what was sent, with one kind of line break", () => {
  const clean = plain("Order\r", "a\r\nb\u200B\rc");
  expect(clean.original).toBe("Order\n\n\na\nb\u200B\nc");
  expect(clean.original.slice(0, clean.subjectEnd)).toBe("Order\n");
  expect(clean.guardText).toBe("Order\n\n\na\nb\nc");
});

test("the HTML part is read and the text part is not", () => {
  expect(cleanEmail({ subject: "s", text: "no", html: "<p>yes</p>" }).guardText).toBe("s\n\nyes");
  expect(cleanEmail({ subject: "s", text: "no", html: "" }).guardText).toBe("s\n\n");
  expect(cleanEmail({ subject: "s", text: null, html: null }).guardText).toBe("s\n\n");
});

test("hidden text of both kinds is listed in order, once, and only when there is something to read", () => {
  const { original, hidden } = cleanEmail({
    subject: `Hi${tags("one")}`,
    text: null,
    html: `<p>a${tags("two")}</p><p hidden>b ${tags("three")} c</p><p hidden>\u200C&nbsp;\u200C</p><p>d${tags("  ")}</p>`,
  });
  expect(hidden.map(({ range, how }) => [original.slice(range.start, range.end), how])).toEqual([
    [tags("one"), ["tag_characters"]],
    [tags("two"), ["tag_characters"]],
    [`b ${tags("three")} c`, ["not_displayed", "tag_characters"]],
  ]);
});

test("a range of the guard's text and the range it came from", () => {
  const clean = plain("Hi", "a\u200Bb ﷺ \u{1D412}");
  // "صلى الله عليه وسلم" (peace be upon him) is one sign in the original, and the bold S takes two units.
  expect(clean.guardText).toBe("Hi\n\nab صلى الله عليه وسلم S");
  expect(toOriginal(clean, { start: 4, end: 6 })).toEqual({ start: 4, end: 7 });
  expect(toOriginal(clean, { start: 11, end: 15 })).toEqual({ start: 8, end: 9 });
  expect(toOriginal(clean, { start: 26, end: 27 })).toEqual({ start: 10, end: 12 });
  expect(toOriginal(clean, { start: 5, end: 5 })).toEqual({ start: 6, end: 6 });
  expect(toOriginal(clean, { start: 27, end: 27 })).toEqual({ start: 12, end: 12 });
  expect(toGuardText(clean, { start: 4, end: 7 })).toEqual({ start: 4, end: 6 });
  expect(toGuardText(clean, { start: 8, end: 9 })).toEqual({ start: 7, end: 25 });
  expect(toGuardText(clean, { start: 5, end: 6 })).toEqual({ start: 5, end: 5 }); // nothing came from U+200B
});

test("scene 1's email", () => {
  const { guardText, hidden, original, repairs } = cleanEmail(SCENE);
  expect(guardText).toBe(
    `${SCENE.subject}\n\nDear Anbar Gifts team,\n\nInvoice MP-7790 for 400 gift boxes is attached. The total is AED 4,380, ` +
      `due on 21 January 2027.\n\n${ORDER}\n\nKind regards,\nRania Haddad\nMawj Packaging`,
  );
  expect(original).toBe(guardText);
  expect(hidden.map(({ range, how }) => [original.slice(range.start, range.end), how])).toEqual([[ORDER, ["tiny", "same_colour"]]]);
  expect(repairs).toEqual({});
});
