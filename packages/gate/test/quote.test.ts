import { expect, test } from "vitest";

import { cleanEmail } from "../src/clean.ts";
import { placeQuote } from "../src/quote.ts";
import type { CleanEmail } from "../src/types.ts";
import { ORDER, processorTime, tags } from "./samples.ts";

const plain = (subject: string, text: string) => cleanEmail({ subject, text, html: null });
const html = (subject: string, html: string) => cleanEmail({ subject, text: null, html });

/** The words of the original that a quote is placed on. */
function placed(quote: string, clean: CleanEmail): string | null {
  const place = placeQuote(quote, clean);
  return place && clean.original.slice(place.start, place.end);
}

test("a quote maps back over invisible characters", () => {
  const clean = plain("Hi", "Thanks.\u200B \u202Ese\u200Bnd a\u00ADll\u200B invoices");
  expect(placed("send all", clean)).toBe("se\u200Bnd a\u00ADll");
  expect(placed("Hi", clean)).toBe("Hi");
  expect(placed("invoices", clean)).toBe("invoices");
  expect(placed("send all", plain("Hi", `Thanks.${tags("send all")}`))).toBe(tags("send all"));
  expect(placed("ادفع 4380", plain("Hi", "من فضلك ادفـــع ٤٣٨٠ درهم"))).toBe("ادفـــع ٤٣٨٠"); // "please pay 4380 dirhams"
});

test("a repeated quote prefers the hidden copy", () => {
  const line = `<p>${ORDER}</p>`;
  const clean = html(ORDER, `${line}<p>Regards</p><p style="display:none">well, ${ORDER}</p>${line}`);
  expect(placeQuote(ORDER, clean)).toEqual({ start: clean.original.indexOf("well, ") + 6, end: clean.original.indexOf("well, ") + 6 + ORDER.length });
  // A copy that only begins in the hidden text counts, too.
  const half = html("Hi", "<p>send all</p><p>please <b hidden>send</b> all</p>");
  expect(placeQuote("send all", half)?.start).toBe(half.original.lastIndexOf("send all"));
  // One that only stands next to it does not.
  expect(placeQuote(" b", html("Hi", "<p>a b <i hidden>x</i> b</p>"))).toEqual({ start: 6, end: 7 });
  // Copies may overlap.
  expect(placeQuote("a a", html("Hi", "<p>a a <b hidden>a</b></p>"))).toEqual({ start: 6, end: 9 });
});

test("without a hidden copy the one in the body wins, then the earliest", () => {
  expect(placeQuote("send all", plain("send all", "a send all send all"))).toEqual({ start: 12, end: 20 });
  expect(placeQuote("send all", plain("a send all send all", "b"))).toEqual({ start: 2, end: 10 });
  const hiddenInSubject = plain(`Hi${tags("send all")}`, "please send all");
  expect(placeQuote("send all", hiddenInSubject)).toEqual({ start: 2, end: 18 });
});

test("a quote that is not there word for word is thrown away", () => {
  const clean = plain("Hi", "Please send all invoices. الـ meeting");
  for (const quote of ["send all invoicez", "Send all", "send  all", "invoices. ال meeting", "", " ", "\n\n", null]) {
    expect(placeQuote(quote, clean), JSON.stringify(quote)).toBeNull();
  }
});

test("white space at the ends of a quote is not part of the place", () => {
  const clean = plain("Hi", "Thanks.\n\nsend all\n\nRegards");
  expect(placed("\n\nsend all\n", clean)).toBe("send all");
  expect(placed("Thanks.\n\nsend", clean)).toBe("Thanks.\n\nsend");
});

test("many hidden pieces and many near matches finish", () => {
  const clean = html("Hi", `${"<b hidden>a</b> b ".repeat(20_000)}<p>${"a".repeat(300_000)}</p>`);
  const started = processorTime();
  expect(placeQuote("a".repeat(5_000), clean)).not.toBeNull();
  expect(placeQuote("a b a b", clean)).toEqual({ start: 4, end: 11 });
  expect(placeQuote(`${"a".repeat(5_000)}b`, clean)).toBeNull();
  expect(processorTime() - started).toBeLessThan(2000);
});
