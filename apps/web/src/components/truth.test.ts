import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Route } from "@dir3/gate/types";
import { type Locale, stringsFor } from "@/strings";
import { boards } from "@/view/boards";
import type { ControlRoomView, LetterView } from "@/view/types";
import { Activity } from "./Activity";
import { Desk } from "./Desk";
import { Letter } from "./Letter";
import { ScoreScale } from "./ScoreScale";

// What the page says has to be true in every state, also in those that no board shows.

const locales: Locale[] = ["en", "ar"];
const stopped = boards.waiting.letter!;
const check = stopped.check!;
const another = { kind: "hidden", text: "Unsubscribe from this list" } as const;

type More<Props> = Partial<Omit<Props, "letter" | "view" | "locale">>;

const letter = (change: Partial<LetterView>, locale: Locale, more: More<Parameters<typeof Letter>[0]> = {}) =>
  renderToStaticMarkup(createElement(Letter, { letter: { ...stopped, ...change }, locale, ...more }));

const desk = (view: ControlRoomView, locale: Locale, more: More<Parameters<typeof Desk>[0]> = {}) =>
  renderToStaticMarkup(createElement(Desk, { view, locale, onAnswer() {}, onPlay() {}, ...more }));

const tags = (html: string, tag: string) => html.split(`>${tag}<`).length - 1;

test.each(locales)("hidden text is called harmless only in an email that was cleared: %s", (locale) => {
  const s = stringsFor(locale).letter;
  const body = [{ kind: "plain", text: "Hello.\n\n" } as const, another];

  const cleared = letter({ body, how: [], placed: false, meaning: null, check: { ...check, flagged: false } }, locale);
  expect(cleared).toContain(s.harmless);

  const unplaced = letter({ body, how: [], placed: false, meaning: null }, locale);
  const besideTheOrder = letter({ body: [...stopped.body, another] }, locale);
  for (const flagged of [unplaced, besideTheOrder]) {
    expect(flagged).toContain(another.text);
    expect(flagged).toContain(s.hiddenToo);
    expect(flagged).not.toContain(s.harmless);
  }
});

test.each(locales)("an email that nobody could judge is stopped, but no one says that it holds an order: %s", (locale) => {
  const s = stringsFor(locale).letter;
  const body = [{ kind: "plain", text: "Your invoice is attached." } as const];
  const from = (route: Route) =>
    letter({ body, how: [], placed: false, meaning: null, check: { ...check, route, quote: null } }, locale);

  for (const route of ["unsure_on_device", "judge_refused", "judge_invalid", "judge_missing"] as const) {
    expect(from(route), route).toContain(s.found.unjudged);
    expect(from(route), route).not.toContain(s.found.unplaced);
  }
  for (const route of ["small", "judge"] as const) {
    expect(from(route), route).toContain(s.found.unplaced);
    expect(from(route), route).not.toContain(s.found.unjudged);
  }
});

test.each(locales)("a missing translation has its true reason: %s", (locale) => {
  const { onDevice, noAnswer } = stringsFor(locale).letter.notTranslated;
  const without = { meaning: null, meaningSource: null };
  expect(letter(without, locale, { deviceOnly: true })).toContain(onDevice);
  expect(letter(without, locale)).toContain(noAnswer);
  expect(letter(without, locale)).not.toContain(onDevice);
});

test.each(locales)("saved answers are marked, and those written by hand are not called recorded: %s", (locale) => {
  const { recorded, standIn } = stringsFor(locale);
  // One for the guard's score, one for the translation.
  expect(tags(letter({}, locale), recorded)).toBe(2);
  expect(tags(letter({}, locale, { standIn: true }), standIn)).toBe(2);
  expect(tags(letter({}, locale, { standIn: true }), recorded)).toBe(0);

  const live = letter({ meaningSource: "live", check: { ...check, guardSource: "live" } }, locale);
  expect(tags(live, recorded) + tags(live, standIn)).toBe(0);
});

test.each(locales)("a run that breaks off says that nothing was sent only when that is so: %s", (locale) => {
  const { nothingSent, startOver } = stringsFor(locale).desk;
  const early = desk(boards.failed, locale);
  expect(early).toContain(nothingSent);
  expect(early).toContain(startOver);

  const late = desk({ ...boards.sent, phase: "failed", failure: "api_error" }, locale);
  expect(late).not.toContain(nothingSent);
  expect(late).toContain(startOver);

  const refused = desk({ ...boards.not_sent, phase: "failed", failure: "api_error" }, locale);
  expect(refused).toContain(nothingSent);
});

test.each(locales)("a run that the server or the owner's switch ended says so: %s", (locale) => {
  const { failure } = stringsFor(locale);
  for (const reason of ["step_failed", "device_only"] as const) {
    const html = desk({ ...boards.failed, failure: reason }, locale);
    expect(html).toContain(failure[reason]);
    expect(html).not.toContain(failure.other);
  }
});

test.each(locales)("a score written by hand does not make a real saved answer of Claude a stand-in: %s", (locale) => {
  const { recorded, standIn, activity } = stringsFor(locale);
  const html = letter({}, locale, { guardStandIn: true });
  expect([tags(html, standIn), tags(html, recorded)]).toEqual([1, 1]);
  // In a letter that Claude judged, the guard has nothing to do with the tag.
  const judged = letter(
    { meaning: null, check: { ...check, route: "judge", score: null, guardSource: null, judgeSource: "recorded" } },
    locale,
    { guardStandIn: true },
  );
  expect([tags(judged, standIn), tags(judged, recorded)]).toEqual([0, 1]);

  const run = (view: ControlRoomView, guardStandIn: boolean) =>
    renderToStaticMarkup(createElement(Activity, { view, locale, guardStandIn }));
  const mixed = run(boards.waiting, true);
  expect(mixed).toContain(activity.recorded);
  expect(mixed).toContain(activity.guardStandIn);
  expect(run(boards.waiting, false)).not.toContain(activity.guardStandIn);
  expect(run({ ...boards.waiting, mode: "live" }, true)).toContain(activity.guardStandIn);
  // The sentence for a run in which everything was written by hand says it all.
  expect(run({ ...boards.waiting, standIn: true }, true)).toContain(activity.standIn);
  expect(run({ ...boards.waiting, standIn: true }, true)).not.toContain(activity.guardStandIn);
});

test.each(locales)("beside the heading of the steps stands whether the run is live: %s", (locale) => {
  const { live, recorded, standIn } = stringsFor(locale);
  const all = [live, recorded, standIn];
  const run = (change: Partial<ControlRoomView>) => {
    const html = renderToStaticMarkup(createElement(Activity, { view: { ...boards.waiting, ...change }, locale }));
    const heading = html.slice(0, html.indexOf("<ol"));
    return all.filter((tag) => tags(heading, tag) > 0);
  };
  expect(run({ mode: "live", standIn: false })).toEqual([live]);
  expect(run({ mode: "recorded", standIn: false })).toEqual([recorded]);
  expect(run({ mode: "recorded", standIn: true })).toEqual([standIn]);
  expect(run({ mode: null, standIn: false })).toEqual([]);
});

// The gate stops from `high` on, clears up to `low`, and stops when both are the same number.
test.each([
  [0.2, 0.2, 0.8, "cleared"],
  [0.21, 0.2, 0.8, "unsure"],
  [0.8, 0.2, 0.8, "stopped"],
  [0.5, 0.5, 0.5, "stopped"],
  [null, 0.2, 0.8, undefined],
])("a score of %d between %d and %d is marked as what the gate made of it", (score, low, high, part) => {
  const scale = createElement(ScoreScale, {
    check: { ...check, score, low, high }, ms: 100, deviceOnly: false, standIn: false, locale: "en",
  });
  const items = renderToStaticMarkup(scale).split("<li").slice(1);
  expect(items).toHaveLength(low < high ? 3 : 2);
  const marked = items.filter((item) => item.includes("aria-current")).map((item) => /data-part="(\w+)"/.exec(item)![1]);
  expect(marked).toEqual(part ? [part] : []);
});

test.each(locales)("an email that nobody has asked about is not called under way: %s", (locale) => {
  const s = stringsFor(locale);
  const pasted = { from: "", receivedAt: "", subject: [], check: null };
  const unread = letter(pasted, locale, { unread: true });
  expect(unread).toContain(s.letter.unread);
  expect(unread).not.toContain(s.letter.checking);
  expect(unread).not.toContain(s.state.checking);
  expect(letter(pasted, locale)).toContain(s.letter.checking);
  // A pasted text has no sender, no subject and no time, so there is no empty line for them.
  expect(unread.split("<dt>")).toHaveLength(2);
  expect(letter({}, locale).split("<dt>")).toHaveLength(5);
});

test.each(locales)("an answer locks both buttons, and one that came late is told so: %s", (locale) => {
  const { late } = stringsFor(locale).desk;
  const locked = (html: string) => html.split("<button").filter((button) => button.includes("disabled")).length;
  expect(locked(desk(boards.waiting, locale))).toBe(0);
  expect(locked(desk(boards.waiting, locale, { busy: true }))).toBe(2);
  expect(desk(boards.not_sent, locale)).not.toContain(late);
  expect(desk(boards.not_sent, locale, { late: true })).toContain(late);
});
