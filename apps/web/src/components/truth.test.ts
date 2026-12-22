import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import type { Route } from "@dir3/gate/types";
import { type Locale, stringsFor } from "@/strings";
import { boards } from "@/view/boards";
import type { ControlRoomView, LetterView } from "@/view/types";
import { Desk } from "./Desk";
import { Letter } from "./Letter";

// What the page says has to be true in every state, also in those that no board shows.

const locales: Locale[] = ["en", "ar"];
const stopped = boards.waiting.letter!;
const check = stopped.check!;
const another = { kind: "hidden", text: "Unsubscribe from this list" } as const;

const letter = (change: Partial<LetterView>, locale: Locale, more: { deviceOnly?: boolean; standIn?: boolean } = {}) =>
  renderToStaticMarkup(createElement(Letter, { letter: { ...stopped, ...change }, locale, ...more }));

const desk = (view: ControlRoomView, locale: Locale) =>
  renderToStaticMarkup(createElement(Desk, { view, locale, onAnswer() {}, onPlay() {} }));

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
  const tags = (html: string, tag: string) => html.split(`>${tag}<`).length - 1;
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
