import type { Locale } from "@/strings";

// Every time on the page is Dubai's, also for a visitor elsewhere. Dubai is UTC+4 all year.

/** The wall clock in Dubai as "2026-12-22T09:41:07"; "" when `at` is not a time. */
function dubai(at: string): string {
  const ms = Date.parse(at);
  return Number.isNaN(ms) ? "" : new Date(ms + 4 * 60 * 60 * 1000).toISOString().slice(0, 19);
}

/** "09:41" */
export const clock = (at: string) => dubai(at).slice(11, 16);

/** "09:41:07" */
export const clockWithSeconds = (at: string) => dubai(at).slice(11);

/** "22.12.2026 09:41", as on the stamps */
export function stampTime(at: string): string {
  const [year, month, day] = dubai(at).slice(0, 10).split("-");
  return day ? `${day}.${month}.${year} ${clock(at)}` : "";
}

const name = (day: string, locale: Locale, part: Intl.DateTimeFormatOptions) =>
  new Intl.DateTimeFormat(locale === "ar" ? "ar-AE" : "en-GB", { ...part, timeZone: "UTC" }).format(new Date(day));

/** "22 December 2026", "22 ديسمبر 2026" */
export function date(at: string, locale: Locale): string {
  const day = dubai(at).slice(0, 10);
  return day && `${Number(day.slice(8))} ${name(day, locale, { month: "long" })} ${day.slice(0, 4)}`;
}

/** "22 December 2026, 09:41" */
export const dateAndTime = (at: string, locale: Locale) =>
  dubai(at) && `${date(at, locale)}${locale === "ar" ? "،" : ","} ${clock(at)}`;

/** The time of a mail that came on the same day as the newest one, else its weekday. */
export function mailTime(at: string, newest: string, locale: Locale): string {
  const day = dubai(at).slice(0, 10);
  if (!day || day === dubai(newest).slice(0, 10)) return clock(at);
  return name(day, locale, { weekday: locale === "ar" ? "long" : "short" });
}
