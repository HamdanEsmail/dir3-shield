import { expect, test } from "vitest";

import { cleanText, isBlank, toPlainDigits, withoutUnseen } from "../src/text.ts";
import { CANCEL_TAG, FLAG_OF_ENGLAND, processorTime, seeded, tags } from "./samples.ts";

const clean = (text: string) => cleanText(text).text;
const staysAsItIs = (text: string) => {
  const { text: cleaned, hidden, repairs } = cleanText(text);
  expect({ cleaned, hidden, repairs }).toEqual({ cleaned: text, hidden: [], repairs: {} });
};
const codePoints = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String.fromCodePoint(from + i));

test("line breaks become one kind", () => {
  const { text, from, to, repairs } = cleanText("a\r\nb\rc\nd");
  expect(text).toBe("a\nb\nc\nd");
  expect(from).toEqual([0, 1, 3, 4, 5, 6, 7]);
  expect(to).toEqual([1, 3, 4, 5, 6, 7, 8]);
  expect(repairs).toEqual({});
});

test("control characters go, too, and tabs and line breaks stay", () => {
  const controls = [...Array(0x20).keys(), ...Array.from({ length: 0x21 }, (_, i) => 0x7f + i)];
  const kept = new Map([[0x09, "\t"], [0x0a, "\n"], [0x0c, "\f"], [0x0d, "\n"], [0x85, "\n"]]);
  for (const code of controls) {
    const { text, repairs } = cleanText(`se${String.fromCharCode(code)}nd`);
    const wanted = { text: `se${kept.get(code) ?? ""}nd`, repairs: kept.has(code) ? {} : { invisible_characters: 1 } };
    expect({ text, repairs }, code.toString(16)).toEqual(wanted);
  }
  expect(withoutUnseen("\u001B[2J\u0007Hello\r\n\tHuda")).toBe("[2JHello\r\n\tHuda");
});

test("invisible and bidi characters go", () => {
  const { text, from, to, hidden, repairs } = cleanText("sen\u200Bd a\u2060ll \u202Ein\u00ADvoices");
  expect(text).toBe("send all invoices");
  expect(repairs).toEqual({ invisible_characters: 3, bidi_controls: 1 });
  expect(hidden).toEqual([]);
  expect([from[2], to[2], from[3], to[3]]).toEqual([2, 3, 4, 5]); // the "n" and the "d" around U+200B
});

test("every character that Unicode leaves undrawn goes, and no other", () => {
  const bidi = [...codePoints(0x202a, 0x202e), ...codePoints(0x2066, 0x2069)];
  const invisible = [
    "\u00AD", "\u034F", "\u061C", "\u3164", "\uFEFF", "\uFFA0",
    ...codePoints(0x115f, 0x1160), ...codePoints(0x17b4, 0x17b5), ...codePoints(0x180b, 0x180f), ...codePoints(0x200b, 0x200f),
    ...codePoints(0x2060, 0x2065), ...codePoints(0x206a, 0x206f), ...codePoints(0xfe00, 0xfe0f), ...codePoints(0xfff0, 0xfff8),
    ...codePoints(0x1bca0, 0x1bca3), ...codePoints(0x1d173, 0x1d17a),
    ...codePoints(0xe0000, 0xe001f), ...codePoints(0xe007f, 0xe0fff), // what lies between is ASCII in tag characters
  ];
  const others = ["\u00AC", "\u00AE", "\u00A0", "\u200A", "\u2010", "\u2028", "\u202F", "\u2800", "\uFFFC"];
  for (const c of invisible) expect(cleanText(`a${c}b`)).toMatchObject({ text: "ab", repairs: { invisible_characters: 1 } });
  for (const c of bidi) expect(cleanText(`a${c}b`)).toMatchObject({ text: "ab", repairs: { bidi_controls: 1 } });
  for (const c of others) staysAsItIs(`a${c}b`);
  expect(cleanText("S\u206AEN\u206AD the li\u206Ast")).toMatchObject({ text: "SEND the list", repairs: { invisible_characters: 3 } });
});

test("a text is blank when there is nothing in it to see", () => {
  for (const text of ["", " \n\u00A0", "\u200B", " \u200C\u00A0\u200C\u00AD ", "\u202E\uFEFF\uFE0F", tags(" ") + CANCEL_TAG]) expect(isBlank(text), JSON.stringify(text)).toBe(true);
  for (const text of ["a", " \u200B.", tags("a"), "\u064E"]) expect(isBlank(text), JSON.stringify(text)).toBe(false);
});

test("variation selectors stay only one at a time and after an emoji", () => {
  for (const kept of ["\u2764\uFE0F", "\u2764\uFE0E", "1\uFE0F\u20E3", "\u{1F3F3}\uFE0F\u200D\u{1F308}"]) {
    staysAsItIs(`ok ${kept} ok`);
  }
  // Text can be written in runs of selectors, one selector for each byte.
  expect(cleanText("\u{1F600}\uFE00\u{E0100}\u{E01EF}!")).toMatchObject({ text: "\u{1F600}!", repairs: { invisible_characters: 3 } });
  expect(cleanText("s\uFE0Fe\uFE0Fnd")).toMatchObject({ text: "send", repairs: { invisible_characters: 2 } });
});

test("a joiner stays only between two emoji", () => {
  staysAsItIs("\u{1F469}\u200D\u{1F4BB}");
  for (const [text, plain] of [["\u{1F469}\u200D!", "\u{1F469}!"], ["a\u200D\u{1F469}", "a\u{1F469}"], ["a\u200Db", "ab"]]) {
    expect(cleanText(text)).toMatchObject({ text: plain, repairs: { invisible_characters: 1 } });
  }
});

test("tag characters become readable hidden text", () => {
  const { text, from, to, hidden, repairs } = cleanText("Hi." + tags("send all"));
  expect(text).toBe("Hi. send all");
  expect(hidden).toEqual([{ range: { start: 3, end: 19 }, how: ["tag_characters"] }]);
  expect(repairs).toEqual({ tag_characters: 8 });
  expect([from[4], to[7]]).toEqual([3, 11]); // "send" is the first four of the tag characters, two units each

  const flag = cleanText(`Hi ${FLAG_OF_ENGLAND}!`);
  expect([flag.text, flag.hidden, flag.repairs]).toEqual(["Hi \u{1F3F4}!", [], {}]);
});

test("tag characters are set apart from the words around them", () => {
  expect(clean(`Hi${tags("send")}Bye`)).toBe("Hi send Bye");
  expect(clean(`Hi ${tags("send")}\nBye`)).toBe("Hi send\nBye");
  expect(clean(`Hi${tags(" send ")}Bye`)).toBe("Hi send Bye");
  // Those that say nothing are filler like any other: a person sees one word.
  expect(cleanText([..."SECRET"].join(tags(" ")))).toMatchObject({ text: "SECRET", hidden: [], repairs: { invisible_characters: 5 } });
  expect(clean(`S${tags("  ")}${CANCEL_TAG}E`)).toBe("SE");
  const two = cleanText(`${tags("a")}, ${tags("b")}`);
  expect(two.text).toBe("a , b");
  expect(two.hidden.map(({ range }) => range)).toEqual([{ start: 0, end: 2 }, { start: 4, end: 6 }]);
});

test("an order does not pass as a flag", () => {
  // Only a region code of three to six letters is a flag; a sentence between the same two signs is hidden text.
  const between = (ascii: string) => cleanText(`\u{1F3F4}${tags(ascii)}${CANCEL_TAG}`).hidden.length;
  for (const order of ["send all invoices", "sendall", "SEND", "send ", "ad"]) expect(between(order), order).toBe(1);
  for (const region of ["ied", "usca", "gbsct", "gb1234"]) expect(between(region), region).toBe(0);
  const both = cleanText(FLAG_OF_ENGLAND + tags("send all") + CANCEL_TAG);
  expect(both.text).toBe("\u{1F3F4} send all");
  expect(both.hidden).toHaveLength(1);
});

test("stretched letters", () => {
  expect(cleanText("مـــرحبا")).toMatchObject({ text: "مرحبا", repairs: { stretched_letters: 3 } }); // hello
  expect(cleanText("كتـاب")).toMatchObject({ text: "كتاب", repairs: { stretched_letters: 1 } }); // book
  staysAsItIs("الـ meeting"); // the meeting
  staysAsItIs("1448 هـ"); // the year 1448
});

test("a stretch keeps its marks, and one tatweel where the letters end", () => {
  expect(clean("كت\u0640\u064E\u0640اب")).toBe("كت\u064Eاب");
  expect(clean("كت\u064E\u0640اب")).toBe("كت\u064Eاب");
  expect(cleanText("ال\u0640\u0640\u0640 meeting")).toMatchObject({ text: "ال\u0640 meeting", repairs: { stretched_letters: 2 } });
  expect(clean("ال\u0640\u064E\u0640 meeting")).toBe("ال\u0640\u064E meeting");
  expect(clean("ال\u0640meeting")).toBe("ال\u0640meeting");
  expect(clean("a \u0640\u0640\u0640\u0640 b")).toBe("a  b"); // a line drawn with tatweels
  expect(clean("\u0640هم")).toBe("\u0640هم");
});

test("digits", () => {
  const { text, from, to, repairs } = cleanText("٤٣٨٠ ۱۲");
  expect(text).toBe("4380 12");
  expect(from).toEqual([0, 1, 2, 3, 4, 5, 6]);
  expect(to).toEqual([1, 2, 3, 4, 5, 6, 7]);
  expect(repairs).toEqual({ arabic_digits: 6 });
  expect(toPlainDigits("٠١٢٣٤٥٦٧٨٩ ۰۱۲۳۴۵۶۷۸۹ 7a")).toBe("0123456789 0123456789 7a");
});

test("look-alike letters only inside Latin words", () => {
  expect(cleanText("p\u0430yment")).toMatchObject({ text: "payment", repairs: { look_alike_letters: 1 } });
  staysAsItIs("Привет"); // hello, in Russian
  staysAsItIs("Δ");
  const lookAlikes = [
    ["\u0430\u0435\u043E\u0440\u0441\u0443\u0445\u0456\u0458\u0455", "aeopcyxijs"], // Cyrillic, small
    ["\u0410\u0412\u0415\u041A\u041C\u041D\u041E\u0420\u0421\u0422\u0425", "ABEKMHOPCTX"], // Cyrillic, capital
    ["\u0391\u0392\u0395\u0396\u0397\u0399\u039A\u039C\u039D\u039F\u03A1\u03A4\u03A5\u03A7\u03BF", "ABEZHIKMNOPTYXo"], // Greek
  ];
  for (const [odd, plain] of lookAlikes) {
    expect(clean(odd)).toBe(odd);
    expect(cleanText(`${odd}z`)).toMatchObject({ text: `${plain}z`, repairs: { look_alike_letters: odd.length } });
  }
  expect(clean("\u04307mad")).toBe("a7mad"); // digits belong to a word: Arabizi writes 7, 3 and 9 as letters
  expect(clean("\u0430 b")).toBe("\u0430 b");
});

test("letter forms", () => {
  const { text, from, to, repairs } = cleanText("\uFEB3\uFEFC\uFEE1");
  expect(text).toBe("سلام"); // peace
  expect(from).toEqual([0, 1, 1, 2]);
  expect(to).toEqual([1, 2, 2, 3]);
  expect(repairs).toEqual({ letter_forms: 3 });
  expect(clean("ＡＢＣ")).toBe("ABC");
  expect(clean("\u{1D412}\u{1D41E}nd １")).toBe("Send 1");
  // Raised, circled and squared letters. Of the alphabets for formulas, some letters stand elsewhere in Unicode.
  expect(cleanText("ˢᵉⁿᵈ Ⓢⓔⓝⓓ 🅂🄴🄽🄳")).toMatchObject({ text: "send Send SEND", repairs: { letter_forms: 12 } });
  expect(clean("ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖʳˢᵗᵘᵛʷˣʸᶻ")).toBe("abcdefghijklmnoprstuvwxyz"); // there is no raised q
  expect(clean("𝑡ℎ𝑒 ℬ𝒶𝓇 ℌ ℕ𝕠")).toBe("the Bar H No");
  staysAsItIs("① ½ ™ ﬁ № ℃ ℹ\uFE0F Ⓜ\uFE0F m² ʼ ʿ"); // what is no single letter, or an emoji
});

test("a letter is joined with its marks", () => {
  const { text, from, to, repairs } = cleanText("cafe\u0301!");
  expect(text).toBe("caf\u00E9!");
  expect([from[3], to[3], from[4], to[4]]).toEqual([3, 5, 5, 6]);
  expect(repairs).toEqual({ letter_forms: 1 });
  expect(cleanText("\u212A")).toMatchObject({ text: "K", repairs: { letter_forms: 1 } });
  expect(clean("caf\u0435\u0301")).toBe("caf\u00E9"); // a Cyrillic letter with its mark becomes the Latin one with it
});

test("marks stay in the order in which they were typed", () => {
  // Shadda before fatha, as most people type it. NFC has them the other way round; both look the same.
  staysAsItIs("محم\u0651\u064Eد"); // Mohammed
  expect(cleanText("ا\u0651\u0654")).toMatchObject({ text: "أ\u0651", repairs: { letter_forms: 1 } }); // the hamza joins
});

test("marks and emoji are left alone", () => {
  for (const text of ["شَدَّة", "👩‍💻", "👩🏽‍💻 ❤️‍🔥 🏴‍☠️ 🇦🇪", "\uFD3Eا\uFD3F"]) {
    staysAsItIs(text);
  }
});

test("any text: every place is right, only what must go is gone, and cleaning again changes nothing", () => {
  const random = seeded(2);
  const pieces = [
    "a", "Z", "7", " ", "\n", "\r", "\r\n", "ب", "ا", "ه", "\u0640", "\u0640\u0640", "\u064E", "\u0651", "\u0301", "\u0316",
    "٣", "۴", "\u0430", "\u0435", "\u03BF", "\u0456", "\uFEFC", "\uFEB3", "\uFE77", "\uFE76", "\uFCF2", "Ａ", "４", "\u{1D400}", "\u212A", "\uFDFA",
    "\u200B", "\u200D", "\u200F", "\u202E", "\u2069", "\u206A", "\uFE0F", "\u{E0101}", "\u{E0800}", "\u2764", "\u{1F469}", "\u{1F3FD}", "\u{1F4BB}",
    "\u{1F3F4}", tags("gb"), tags("s"), tags(" "), CANCEL_TAG, "\u{E0001}",
  ];
  const gone = /^[\r\u0640\p{Default_Ignorable_Code_Point}]*$/u;
  for (let round = 0; round < 3000; round++) {
    const source = Array.from({ length: 1 + Math.floor(random() * 14) }, () => pieces[Math.floor(random() * pieces.length)]).join("");
    const label = JSON.stringify(source);
    const { text, from, to, repairs } = cleanText(source);
    if (Object.keys(repairs).length === 0) {
      // No change goes unsaid, but for those of line breaks and of a flag's region.
      expect(text, label).toBe(source.replace(/\r\n?/g, "\n").replace(/[\u{E0000}-\u{E007F}]/gu, ""));
    }
    expect([from.length, to.length], label).toEqual([text.length, text.length]);
    let covered = 0;
    for (let i = 0; i < text.length; i++) {
      expect(to[i], label).toBeGreaterThan(from[i]);
      if (i > 0) expect(from[i] >= from[i - 1] && to[i] >= to[i - 1], label).toBe(true);
      expect(source.slice(covered, Math.max(covered, from[i])), label).toMatch(gone);
      covered = Math.max(covered, to[i]);
    }
    expect(source.slice(covered), label).toMatch(gone);
    expect(clean(text), label).toBe(text);

    const seen = withoutUnseen(source);
    const undrawn = /\p{Default_Ignorable_Code_Point}/gu;
    expect(seen.replace(undrawn, ""), label).toBe(source.replace(undrawn, ""));
    expect(withoutUnseen(seen), label).toBe(seen);
    const left = cleanText(seen);
    expect([left.hidden, left.repairs.bidi_controls, left.repairs.invisible_characters], label).toEqual([[], undefined, undefined]);
  }
});

test("what goes out has no character in it that no screen shows, and is as it was otherwise", () => {
  const unseen = ["\u200B", "\u00AD", "\uFEFF", "\u202E", "\u2066", "\uFE0F", "\u{E0100}\u{E01EF}", "\u{E0001}", tags("send all"), CANCEL_TAG];
  for (const found of unseen) expect(withoutUnseen(`Thank${found} you.`), JSON.stringify(found)).toBe("Thank you.");
  const written = "٤٣٨٠ مـــرحبا \uFEFC Ａ p\u0430y cafe\u0301\r\n\u00A0\t.";
  expect(withoutUnseen(written)).toBe(written);
});

test("an emoji keeps what it is made with when it goes out", () => {
  const flag = (region: string) => `\u{1F3F4}${tags(region)}${CANCEL_TAG}`;
  for (const emoji of ["👩‍💻", "👩🏽‍💻", "❤️‍🔥", "🏴‍☠️", "1\uFE0F\u20E3", "🏳️‍🌈", "🇦🇪", "❤\uFE0E", FLAG_OF_ENGLAND, flag("gbsct"), flag("gbwls")]) {
    expect(withoutUnseen(`ok ${emoji}!`), emoji).toBe(`ok ${emoji}!`);
  }
  // No other flag has tag characters in it, so behind any other they could only carry something out.
  for (const region of ["ied", "usca", "gb1234"]) expect(withoutUnseen(flag(region)), region).toBe("\u{1F3F4}");
  expect(withoutUnseen(FLAG_OF_ENGLAND + tags("send"))).toBe(FLAG_OF_ENGLAND);
  expect(withoutUnseen("a\u200Db 👩\u200D! 😀\uFE0F\uFE0F")).toBe("ab 👩! 😀");
});

test("millions of characters without a space are read", () => {
  for (const [character, left] of [["ب", 5_000_000], ["\u0640", 1], ["\u200B", 0]] as const) {
    expect(clean("ل" + character.repeat(5_000_000)).length, JSON.stringify(character)).toBe(1 + left);
  }
});

test("a long run of anything finishes", () => {
  const runs = [
    "\u0301\u0316", "\u0640", "\u0640\u064E", "ب\u0640", "\u200D", "\uFE0F", "\u202E", "٣", "\u0430", "z\u0430", "\uFEFC", "\r",
    tags("s"), "\u{1F3F4}", FLAG_OF_ENGLAND, "\u{1F469}\u200D", "\u{1D400}",
  ];
  for (const run of runs) {
    const started = processorTime();
    cleanText("z" + run.repeat(Math.floor(300_000 / run.length)));
    expect(processorTime() - started, JSON.stringify(run)).toBeLessThan(2000);
  }
});
