import { expect, test } from "vitest";
import { clock, clockWithSeconds, date, dateAndTime, mailTime, stampTime, waitOf } from "./time";

const at = "2026-12-22T09:41:07+04:00";

test("times are Dubai's, whatever zone they come in", () => {
  expect(clock(at)).toBe("09:41");
  expect(clock("2026-12-22T05:41:07.250Z")).toBe("09:41");
  expect(clockWithSeconds(at)).toBe("09:41:07");
  expect(stampTime("2026-12-22T21:05:00Z")).toBe("23.12.2026 01:05");
});

test("dates in both languages, with Latin digits", () => {
  expect(date("2027-01-21", "en")).toBe("21 January 2027");
  expect(date("2027-01-21", "ar")).toBe("21 يناير 2027");
  expect(dateAndTime(at, "en")).toBe("22 December 2026, 09:41");
  expect(dateAndTime(at, "ar")).toBe("22 ديسمبر 2026، 09:41");
});

test("mail of another day shows its weekday", () => {
  expect(mailTime("2026-12-22T08:20:00+04:00", at, "en")).toBe("08:20");
  expect(mailTime("2026-12-21T17:05:00+04:00", at, "en")).toBe("Mon");
  expect(mailTime("2026-12-21T17:05:00+04:00", at, "ar")).toBe("الاثنين");
});

test("a time that cannot be read is left out, not shown as an error", () => {
  expect(clock("")).toBe("");
  expect(dateAndTime("soon", "en")).toBe("");
});

test("a wait is rounded up, in the unit that a person would name", () => {
  expect(waitOf(400, "en")).toBe("1 second");
  expect(waitOf(19_100, "en")).toBe("20 seconds");
  expect(waitOf(60_000, "en")).toBe("60 seconds");
  expect(waitOf(61_000, "en")).toBe("2 minutes");
  expect(waitOf(59 * 60_000, "en")).toBe("59 minutes");
  expect(waitOf(13.2 * 3_600_000, "en")).toBe("14 hours");
});

test("in Arabic the unit agrees with its number", () => {
  const seconds = (n: number) => waitOf(n * 1000, "ar");
  expect([1, 2, 3, 11, 60].map(seconds)).toEqual(["ثانية واحدة", "ثانيتين", "3 ثوانٍ", "11 ثانية", "60 ثانية"]);
  expect(waitOf(2 * 3_600_000, "ar")).toBe("ساعتين");
  expect(waitOf(14 * 3_600_000, "ar")).toBe("14 ساعة");
});
