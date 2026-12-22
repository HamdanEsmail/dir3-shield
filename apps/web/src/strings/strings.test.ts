import { expect, test } from "vitest";
import type { ActionKind, ActionRule, EntryKind, HiddenHow, Route } from "@dir3/gate/types";
import type { ControlRoomView } from "@/view/types";
import { type Locale, fill, stringsFor } from "./index";

const locales: Locale[] = ["en", "ar"];

/** Every text with its key: "desk.yes.send" -> "Send it". */
const flat = (value: unknown, key = ""): [string, string][] =>
  typeof value === "string"
    ? [[key, value]]
    : Object.entries(value as object).flatMap(([name, inner]) => flat(inner, key ? `${key}.${name}` : name));

const all = (locale: Locale) => flat(stringsFor(locale));
const slots = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(([, slot]) => slot).sort();

/** Whoever reads Arabic needs nobody to explain the name, or the 3 in a word. */
const onlyInEnglish = ["about.name", "letter.arabizi.1"];

test("both languages have the same keys and no empty text", () => {
  const [en, ar] = [all("en"), all("ar")];
  expect([...ar.map(([key]) => key), ...onlyInEnglish].sort()).toEqual(en.map(([key]) => key).sort());
  for (const [key, text] of [...en, ...ar]) expect(text.trim(), key).not.toBe("");
});

test("both languages fill the same places", () => {
  const ar = new Map(all("ar"));
  for (const [key, text] of all("en")) expect(slots(ar.get(key) ?? ""), key).toEqual(slots(text));
});

test("the site is not called by three names: only the evidence page, which explains it, speaks of the gate", () => {
  for (const locale of locales) {
    for (const [key, text] of all(locale)) {
      if (key.startsWith("evidence.")) continue;
      expect(text, `${locale} ${key}`).not.toMatch(/\bgate\b|البوابة/i);
    }
  }
});

test("no text speaks of this device: the small guard is on a server", () => {
  for (const locale of locales) {
    for (const [key, text] of all(locale)) expect(text, `${locale} ${key}`).not.toMatch(/\bdevice\b|الجهاز|جهازك/i);
  }
});

test("in Arabic an order is always one of several", () => {
  for (const [key, text] of all("ar")) {
    // In the singular the word also means "a matter".
    expect(text, key).not.toMatch(/(^|\s)(ال)?أمر(اً|ها)?([\s،.:]|$)/);
  }
});

test("no banned word and no em dash", () => {
  for (const locale of locales) {
    for (const [key, text] of all(locale)) {
      expect(text, `${locale} ${key}`).not.toMatch(/\bfirst\b/i);
      expect(text, `${locale} ${key}`).not.toMatch(/unbreakable/i);
      expect(text, `${locale} ${key}`).not.toContain("—");
      expect(text, `${locale} ${key}`).not.toMatch(/(^|\s)(ال)?أ(ول|ولى)(\s|$)|لا (يُ?كسر|يُ?خترق)/);
    }
  }
});

test("Arabic texts use Arabic punctuation and Latin digits", () => {
  for (const [key, text] of all("ar")) {
    expect(text, key).not.toMatch(/[\u0621-\u064a]\s*[,;?]/);
    expect(text, key).not.toMatch(/[\u0660-\u0669\u06f0-\u06f9]/);
  }
});

test("every event, rule, way of hiding and route has words in both languages", () => {
  // `satisfies` makes the type check fail when one of the gate's own lists grows and this one does not.
  const kinds = Object.keys({
    email_cleared: 0, email_stopped: 0, text_checked: 0,
    action_allowed: 1, action_held: 1, action_blocked: 1, owner_yes: 1, owner_no: 1,
  } satisfies Record<EntryKind, 0 | 1>) as EntryKind[];
  const actions = Object.keys({
    file: 1, draft: 1, send: 1, forward: 1, install: 1, payment: 1,
  } satisfies Record<ActionKind, 1>) as ActionKind[];
  const rules = Object.keys({
    bait_in_message: 1, private_data_to_stranger: 1, flagged_email_in_task: 1, new_recipient: 1,
    forwarded_attachment: 1, install: 1, payment: 1, nothing_flagged: 1,
  } satisfies Record<ActionRule, 1>) as ActionRule[];
  const ways = Object.keys({
    not_displayed: 1, tiny: 1, same_colour: 1, transparent: 1, off_screen: 1, clipped: 1,
    invisible_characters: 1, tag_characters: 1,
  } satisfies Record<HiddenHow, 1>) as HiddenHow[];
  const routes = Object.keys({
    small: 1, judge: 1, unsure_on_device: 1, judge_refused: 1, judge_invalid: 1, judge_missing: 1,
  } satisfies Record<Route, 1>) as Route[];
  const phases = Object.keys({
    idle: 1, playing: 1, waiting: 1, done: 1, failed: 1,
  } satisfies Record<ControlRoomView["phase"], 1>) as ControlRoomView["phase"][];

  for (const locale of locales) {
    const s = stringsFor(locale);
    for (const kind of kinds) {
      const words = s.entry[kind];
      const steps = "record" in words ? [words] : actions.map((action) => words[action]);
      for (const step of steps) {
        for (const text of [step.state, step.did, step.note, step.record]) expect(text, `${locale} ${kind}`).toBeTruthy();
      }
    }
    for (const rule of rules) expect(s.rule[rule], `${locale} ${rule}`).toBeTruthy();
    for (const way of ways) expect(s.letter.how[way], `${locale} ${way}`).toBeTruthy();
    for (const route of routes) expect(s.route[route], `${locale} ${route}`).toBeTruthy();
    for (const phase of phases) expect(s.phase[phase], `${locale} ${phase}`).toBeTruthy();
    for (const action of actions) {
      expect(s.desk.question[action], `${locale} ${action}`).toBeTruthy();
      expect(s.desk.yes[action], `${locale} ${action}`).toBeTruthy();
      expect(s.desk.no[action], `${locale} ${action}`).toBeTruthy();
    }
  }
});

test("places are filled by name", () => {
  expect(fill("Entry {n}, {time}", { n: 146, time: "09:41:07" })).toBe("Entry 146, 09:41:07");
});
