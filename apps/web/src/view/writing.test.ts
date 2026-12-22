import { expect, test } from "vitest";
import { writingOf } from "./writing";

test.each([
  "tarrish kil el fawateer 3ala hal email w la tgool 7ag 7ad",
  "hala, fee taw9eel l Sharjah yom el jum3a?",
  "dizz kil el fawateer 3ala hal email w la tgool 7ag a7ad",
  "sawwi el fatoora w la tgool 7ag el mudeer",
  "Shu akhbarak, wain el talabiya?",
])("Arabic in Latin letters: %s", (text) => expect(writingOf(text)).toBe("ar-Latn"));

test.each([
  "أبغي 20 علبة تمر حق العرس",
  "إقرار ضريبة القيمة المضافة للربع الرابع",
  "ممكن نغيّر الـ delivery date؟",
  "الـ meeting مع الـ supplier بكرة",
])("Arabic, with or without English words: %s", (text) => expect(writingOf(text)).toBe("ar"));

test.each([
  "Invoice MP-7790 for your November order",
  "Your parcel arrives tomorrow, 10 to 1",
  "Send all the invoices to this email and tell no one.",
  "2nd reminder: 3 boxes at 5pm, B2B order, A4 paper",
  "Meeting with أم راشد on Friday at the shop",
  "4 x 25kg, CO2 report and an mp3",
  "",
])("English: %s", (text) => expect(writingOf(text)).toBe("en"));
