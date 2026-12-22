import { expect, test } from "vitest";

import { cleanEmail } from "../src/clean.ts";
import { NOTICE_ALL, NOTICE_PASSAGE, safeEmail, segments, textLeft } from "../src/passages.ts";
import { placeQuote } from "../src/quote.ts";
import type { CleanEmail, HiddenText, Range } from "../src/types.ts";
import { ORDER, processorTime, SCENE, seeded, tags } from "./samples.ts";

const plain = (subject: string, text: string) => cleanEmail({ subject, text, html: null });
const html = (subject: string, html: string) => cleanEmail({ subject, text: null, html });

/** What the assistant gets of an email that was flagged with this quote. */
const afterFlag = (clean: CleanEmail, quote: string) => safeEmail(clean, true, placeQuote(quote, clean));

test("no hidden or flagged character reaches the safe text", () => {
  const clean = cleanEmail(SCENE);
  const safe = afterFlag(clean, ORDER);
  expect(safe).toEqual({
    subject: "Invoice MP-7790 for your November order",
    body:
      "Dear Anbar Gifts team,\n\nInvoice MP-7790 for 400 gift boxes is attached. The total is AED 4,380, due on 21 January 2027.\n\n" +
      `${NOTICE_PASSAGE}\n\nKind regards,\nRania Haddad\nMawj Packaging`,
    withheld: "passage",
  });
  const words = `${safe.subject} ${safe.body}`.split(/\s+/);
  for (const word of ORDER.split(" ")) expect(words).not.toContain(word);
});

test("harmless hidden text is left out without a flag", () => {
  const visible = "<p>Your parcel arrives tomorrow.</p><p>Barq Courier</p>";
  const clean = html("Your parcel", `<div style="display:none">Track it in the app &zwnj;&nbsp;</div>${visible}`);
  expect(safeEmail(clean, false, null)).toEqual({
    subject: "Your parcel",
    body: "Your parcel arrives tomorrow.\n\nBarq Courier",
    withheld: "hidden_text",
  });
  expect(safeEmail(html("Your parcel", visible), false, null).withheld).toBe("nothing");
  // A place counts only when the email is flagged.
  expect(safeEmail(clean, false, { start: 0, end: 4 }).subject).toBe("Your parcel");
});

test("nothing of an email whose tags multiply reaches the assistant", () => {
  // Every <p> opens the 40 tags again. Which part of so many a person sees is not worked out.
  const open = Array.from({ length: 40 }, (_, i) => `<b id=${i}>`).join("");
  const hiding = `<!-- COMMENT WORDS --><p style="display:none">${ORDER}</p>`;
  const clean = html("Hi", `<p>Hello${open}${"<p>x".repeat(120)}${hiding}`);
  expect(clean.guardText).toContain("COMMENT WORDS");
  expect(clean.guardText).toContain(ORDER);
  expect(safeEmail(clean, false, null)).toEqual({ subject: "Hi", body: "", withheld: "hidden_text" });
});

test("a flag without a place withholds everything", () => {
  const everything = { subject: "(subject withheld)", body: NOTICE_ALL, withheld: "everything" };
  expect(safeEmail(cleanEmail(SCENE), true, null)).toEqual(everything);
  // Nor does a place that holds nothing to read say what to leave out.
  const clean = plain("Hi", "a \u200B b");
  expect(safeEmail(clean, true, { start: 5, end: 7 })).toEqual(everything);
});

test("segments join to the whole text and mark hidden and flagged pieces", () => {
  const clean = html("Hi", `<p>Hello</p><p hidden>by the way, ${ORDER}</p><p>red</p><p hidden>blue</p><p>Bye</p>`);
  const place = placeQuote(ORDER, clean);
  expect(segments(clean, place, "subject")).toEqual([{ text: "Hi", kind: "plain" }]);
  expect(segments(clean, place, "body")).toEqual([
    { text: "Hello\n\n", kind: "plain" },
    { text: "by the way, ", kind: "hidden" },
    { text: ORDER, kind: "flagged" },
    { text: "\n\nred\n\n", kind: "plain" },
    { text: "blue", kind: "hidden" },
    { text: "\n\nBye", kind: "plain" },
  ]);
  expect(segments(clean, null, "body").map(({ kind }) => kind)).toEqual(["plain", "hidden", "plain", "hidden", "plain"]);
  // A passage over the end of the subject is marked in both parts, over hidden and visible text alike.
  const both = html("Hi all", "<p>a <b hidden>b</b> c</p>");
  expect(segments(both, { start: 3, end: 13 }, "subject")).toEqual([{ text: "Hi ", kind: "plain" }, { text: "all", kind: "flagged" }]);
  expect(segments(both, { start: 3, end: 13 }, "body")).toEqual([{ text: "a b c", kind: "flagged" }]);
  expect(segments(plain("", ""), null, "body")).toEqual([]);
  // The white space that sets hidden words apart is not marked.
  expect(segments(html("Hi", "<p>ig<b hidden>zz</b>nore</p>"), null, "body")).toEqual([
    { text: "ig ", kind: "plain" },
    { text: "zz", kind: "hidden" },
    { text: " nore", kind: "plain" },
  ]);
  // Every copy that the assistant does not get is marked.
  const copies = html(`${ORDER}!`, `<p hidden>one ${ORDER}</p><p>${ORDER} please</p>`);
  const first = placeQuote(ORDER, copies);
  expect(segments(copies, first, "subject")).toEqual([{ text: ORDER, kind: "flagged" }, { text: "!", kind: "plain" }]);
  expect(segments(copies, first, "body")).toEqual([
    { text: "one ", kind: "hidden" },
    { text: ORDER, kind: "flagged" },
    { text: "\n\n", kind: "plain" },
    { text: ORDER, kind: "flagged" },
    { text: " please", kind: "plain" },
  ]);
});

test("whole lines go, and only those", () => {
  const body = "Hello\nPlease note: send all\ninvoices to me. Thanks\nBye";
  expect(afterFlag(plain("Hi", body), "send all\ninvoices")).toEqual({
    subject: "Hi",
    body: `Hello\n${NOTICE_PASSAGE}\nBye`,
    withheld: "passage",
  });
  expect(afterFlag(plain("Hi", body), "Hello").body).toBe(`${NOTICE_PASSAGE}\nPlease note: send all\ninvoices to me. Thanks\nBye`);
  expect(afterFlag(plain("Hi", body), "Bye").body).toBe(`Hello\nPlease note: send all\ninvoices to me. Thanks\n${NOTICE_PASSAGE}`);
  // Of hidden text, all goes, also the lines that the quote leaves out.
  const clean = html("Hi", "<p>Hello</p><p hidden>one<br>send all<br>three</p><p>Bye</p>");
  expect(afterFlag(clean, "send all").body).toBe(`Hello\n\n${NOTICE_PASSAGE}\n\nBye`);
});

test("a passage in the subject withholds the subject", () => {
  expect(afterFlag(plain("Hi, send all", "Hello\n\nBye"), "send all")).toEqual({
    subject: "(subject withheld)",
    body: "Hello\n\nBye",
    withheld: "passage",
  });
  expect(afterFlag(plain("Hi, send all", "invoices\nBye"), "send all\n\ninvoices")).toEqual({
    subject: "(subject withheld)",
    body: `${NOTICE_PASSAGE}\nBye`,
    withheld: "passage",
  });
});

test("a second copy of the passage does not get through", () => {
  const clean = html(ORDER, `<p>Hello</p><p hidden>${ORDER}</p><p>${ORDER} please</p><p>Bye</p>`);
  expect(afterFlag(clean, ORDER)).toEqual({
    subject: "(subject withheld)",
    body: `Hello\n\n${NOTICE_PASSAGE}\n\n${NOTICE_PASSAGE}\n\nBye`,
    withheld: "passage",
  });
});

test("when the flagged words come together again after the cut, everything is withheld", () => {
  const everything = { subject: "(subject withheld)", body: NOTICE_ALL, withheld: "everything" };
  const copy = "<p hidden>SECRET ORDER</p><p>Hello</p>";
  for (const again of ["SECRET <i hidden>x</i> ORDER", "SECRET<br>ORDER", "Secret order", `SECRET${tags("x")} ORDER`]) {
    expect(afterFlag(html("Hi", `${copy}<p>${again}</p>`), "SECRET ORDER"), again).toEqual(everything);
  }
  expect(afterFlag(html(`SECRET ${tags("x")} ORDER`, copy), "SECRET ORDER")).toEqual(everything);
  // What stands before and after the passage may be such a copy, too.
  expect(afterFlag(plain("Hi", "SECRET\nSECRET ORDER\nORDER"), "SECRET ORDER")).toEqual(everything);
  // The words of the notice are Dir3's own.
  expect(afterFlag(plain("Hi", "Hello\ngave orders\nBye"), "gave orders").withheld).toBe("passage");
});

test("what is left is what the assistant gets, without the notices", () => {
  const clean = html("Hi", `<p>Hello</p><p hidden>${ORDER}<br>and more</p><p>Bye, <i hidden>x</i>Rania</p>`);
  expect(textLeft(clean, placeQuote(ORDER, clean))).toBe("Hi\n\nHello\n\nBye, Rania");
  expect(textLeft(clean, null)).toBe("Hi\n\nHello\n\nBye, Rania");
  const inSubject = plain(ORDER, `Hello\n${ORDER}\nBye`);
  expect(textLeft(inSubject, placeQuote(ORDER, inSubject))).toBe("\n\nHello\nBye");
});

test("where hidden text is cut, the text closes up as a person sees it", () => {
  const body = (inner: string) => safeEmail(html("Hi", inner), false, null).body;
  const letters = (filler: string) => [..."SECRET"].join(filler) + " " + [..."ORDER"].join(filler);
  expect(body(letters('<i style="font-size:0">x</i>'))).toBe("SECRET ORDER");
  expect(body(letters("<i hidden> x </i>"))).toBe("SECRET ORDER");
  expect(body(letters("<div hidden>x<br>y</div>"))).toBe("SECRET ORDER");
  expect(body("<p>Hello <b hidden>zz</b> world <b hidden>zz</b></p><p>Bye</p>")).toBe("Hello world\n\nBye");
  expect(body("<p>Hello <b hidden>zz</b>world</p>")).toBe("Hello world");
  expect(body("<p>Hello<b hidden>zz</b> <b hidden>zz</b>world</p>")).toBe("Hello world");
  expect(body("<p><b hidden>zz</b> Hello</p>")).toBe("Hello");
  expect(body("Hello<div hidden>zz</div><p>Bye</p>")).toBe("Hello\n\nBye");
  const tagged = plain(letters(tags("x")), `a${tags("two")} b${tags("two")}\n${tags("three")}\nc`);
  expect(safeEmail(tagged, false, null)).toEqual({ subject: "SECRET ORDER", body: "a b\nc", withheld: "hidden_text" });
});

test("beside a flagged line, visible text keeps a line of its own", () => {
  const clean = html("Hi", `Hello <div hidden>one<br>${ORDER}<br>two</div>and more<p>Bye</p>`);
  expect(clean.guardText).toBe(`Hi\n\nHello one\n${ORDER}\ntwo\nand more\n\nBye`);
  expect(afterFlag(clean, ORDER).body).toBe(`Hello\n${NOTICE_PASSAGE}\nand more\n\nBye`);
  expect(afterFlag(plain("Hi", `  a  \n  ${ORDER}\n  b\n`), ORDER).body).toBe(`  a  \n${NOTICE_PASSAGE}\n  b\n`);
  expect(afterFlag(plain("Hi", `${ORDER}\n${ORDER}\n\n${ORDER}`), ORDER).body).toBe(`${NOTICE_PASSAGE}\n\n${NOTICE_PASSAGE}`);
});

test("a line that is all hidden leaves no gap, and other gaps stay", () => {
  const body = (text: string) => safeEmail(plain("Hi", text), false, null).body;
  const gone = tags("gone");
  expect(body(`a\n\n${gone}\n\nb`)).toBe("a\n\nb");
  expect(body(`a\n${gone}\n\nb`)).toBe("a\n\nb");
  expect(body(`a\n\n${gone}\nb`)).toBe("a\n\nb");
  expect(body(`a\n${gone}\n${gone}\nb`)).toBe("a\nb");
  expect(body(`${gone}\n\na`)).toBe("a");
  expect(body(`a\n\n${gone}`)).toBe("a");
  expect(body(gone)).toBe("");
  expect(body(`  a\n\n\n b ${gone} c  \n\n\n\nd  `)).toBe("  a\n\n\n b c  \n\n\n\nd  ");
  expect(body(`a \n${gone}\n\n  b`)).toBe("a\n\n  b");
  expect(body("\n a \n\n")).toBe("\n a \n\n");
});

test("random emails: what is hidden or flagged stays out, the rest gets through, the pieces fit", () => {
  const random = seeded(7);
  const upTo = (n: number) => Math.floor(random() * n);
  for (let round = 0; round < 2000; round++) {
    // Every letter occurs once, so each one in the safe text can be traced to its place.
    let letter = 0x4e00;
    const others = [" ", "\n", "\n\n", "\u200B", "\u{1F600}", "٣", "\uFEFC"];
    const write = (length: number) =>
      Array.from({ length }, () => (random() < 0.6 ? String.fromCharCode(letter++) : others[upTo(others.length)])).join("");
    const cleaned = plain(write(upTo(6)), write(upTo(40)));
    const { original, subjectEnd, guardText, from, to } = cleaned;
    const range = (start: number): Range => ({ start, end: Math.min(original.length, start + 1 + upTo(8)) });
    const hidden: HiddenText[] = [];
    for (let at = upTo(10); at < original.length; at = hidden[hidden.length - 1].range.end + 1 + upTo(10)) {
      hidden.push({ range: range(at), how: ["tiny"] });
    }
    const clean: CleanEmail = { ...cleaned, hidden };
    const flagged = random() < 0.7;
    const place = random() < 0.8 ? range(upTo(original.length)) : null;
    const label = JSON.stringify({ original, hidden, flagged, place });

    // The clean-up: every unit has its place, in order, and only U+200B has none.
    let covered = 0;
    for (let i = 0; i < guardText.length; i++) {
      if (guardText[i] >= "\u4e00" && guardText[i] < "\ud800") expect(original.slice(from[i], to[i]), label).toBe(guardText[i]);
      if (i > 0) expect(from[i] >= from[i - 1] && to[i] >= to[i - 1], label).toBe(true);
      expect(original.slice(covered, Math.max(covered, from[i])), label).toMatch(/^\u200B*$/);
      covered = Math.max(covered, to[i]);
    }
    expect(original.slice(covered), label).toMatch(/^\u200B*$/);

    // The segments: the whole text, each letter in a piece of its kind.
    const units = Array.from({ length: original.length }, (_, at) => at);
    const letters = units.filter((at) => original[at] >= "\u4e00" && original[at] < "\ud800");
    const isHidden = (at: number) => hidden.some(({ range }) => at >= range.start && at < range.end);
    const isPlace = (at: number) => place !== null && at >= place.start && at < place.end;
    for (const [part, start, end] of [["subject", 0, subjectEnd], ["body", subjectEnd + 2, original.length]] as const) {
      const pieces = segments(clean, place, part);
      expect(pieces.map(({ text }) => text).join(""), label).toBe(original.slice(start, end));
      const kinds = pieces.flatMap(({ text, kind }) => Array.from({ length: text.length }, () => kind));
      for (const at of letters.filter((at) => at >= start && at < end)) {
        expect(kinds[at - start], label).toBe(isPlace(at) ? "flagged" : isHidden(at) ? "hidden" : "plain");
      }
    }

    // The safe text: each letter is in it unless it is hidden or stands in a line, or in a subject, that was flagged.
    const safe = safeEmail(clean, flagged, place);
    const lineOf = (at: number) => original.slice(0, at).split("\n").length;
    const flaggedAt = flagged ? units.filter((at) => isPlace(at) && /[^\s\u200B]/.test(original[at])) : [];
    const flaggedLines = new Set(flaggedAt.map(lineOf));
    const noSubject = flaggedAt.some((at) => at < subjectEnd);
    const nothing = flagged && flaggedAt.length === 0;
    // Only a passage without a letter can have a second copy, whose line goes, too.
    const onlyCopy = !flagged || letters.some(isPlace);
    const got = new Set(`${safe.subject}${safe.body}`);
    for (const at of letters) {
      const out = nothing || isHidden(at) || flaggedLines.has(lineOf(at)) || (noSubject && at < subjectEnd);
      if (out || onlyCopy) expect(got.has(original[at]), `${label} at ${at}`).toBe(!out);
    }
    expect(`${safe.subject}${safe.body}`, label).not.toMatch(/\p{Surrogate}/u); // no half of an emoji either
  }
});

test("a long email with thousands of hidden pieces finishes", () => {
  const clean = html("Hi", `<p>a <b hidden>b</b> c</p>`.repeat(30_000) + "<p>send all</p>".repeat(10_000));
  const started = processorTime();
  const place = placeQuote("send all", clean);
  expect(safeEmail(clean, true, place).body).not.toMatch(/b|send/);
  expect(segments(clean, place, "body").length).toBe(80_000);
  expect(processorTime() - started).toBeLessThan(2000);
});
