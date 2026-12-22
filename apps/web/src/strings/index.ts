import type { ActionKind, ActionRule, EntryKind, HiddenHow, Route } from "@dir3/gate/types";
import type { ControlRoomView } from "@/view/types";
import { ar } from "./ar";
import { en } from "./en";

export type Locale = "en" | "ar";

/** The words of one record entry. */
export interface EntryWords {
  /** Beside the mark: "Cleared". */
  state: string;
  /** Under "What your assistant did". */
  did: string;
  note: string;
  /** In the record, and on the desk after an answer. */
  record: string;
}

/** Why a run ended early: the assistant's own reasons and the reasons why Claude gave no answer. */
export type Failure =
  | "refused"
  | "cut_off"
  | "too_long"
  | "no_recording"
  | "no_key"
  | "no_budget"
  | "api_error"
  | "other";

/** Every text of the interface. `{name}` marks a place that `fill` fills. */
export interface Strings {
  page: { title: string; description: string; room: string };
  bar: {
    scenes: string;
    scene: [string, string, string];
    later: string;
    evidence: string;
    record: string;
    /** The name of the other language, in that language. */
    otherLanguage: string;
  };
  idle: {
    title: string;
    text: string;
    play: string;
    stamps: string;
    cleared: string;
    held: string;
    stopped: string;
  };
  state: Record<"checking" | "cleared" | "held" | "stopped", string>;
  inbox: { title: string; deviceOnly: string; deviceOnlyNote: string };
  letter: {
    title: string;
    from: string;
    subject: string;
    received: string;
    checked: string;
    checking: string;
    found: { hidden: string; visible: string; unplaced: string; unjudged: string };
    /** How a found order was hidden, and why that matters. A line breaks between the two. */
    hidden: [string, string];
    inSight: string;
    /** An order was found, but not its place. */
    unplaced: string;
    /** Nobody could say whether there is an order. */
    unjudged: string;
    /** Go into `hidden` as {how}: "a, b and c". */
    how: Record<HiddenHow, string>;
    comma: string;
    and: string;
    /** Beside hidden text in a cleared email. In a stopped one nobody has said that it is harmless. */
    harmless: string;
    hiddenToo: string;
    translated: string;
    notTranslated: { onDevice: string; noAnswer: string };
  };
  /** Beside an answer that was saved earlier: a real one, and one written by hand for testing. */
  recorded: string;
  standIn: string;
  route: Record<Route, string>;
  /** The same routes when the small guard gave no answer at all. */
  routeNoGuard: Record<Exclude<Route, "small">, string>;
  activity: {
    title: string;
    live: string;
    recorded: string;
    standIn: string;
    liveFailed: string;
    checking: string;
    answered: string;
    details: { amount: string; due: string };
  };
  phase: Record<ControlRoomView["phase"], string>;
  entry: Record<Extract<EntryKind, "email_cleared" | "email_stopped" | "text_checked">, EntryWords> &
    Record<Exclude<EntryKind, "email_cleared" | "email_stopped" | "text_checked">, Record<ActionKind, EntryWords>> & {
      /** `email_stopped` when the order stood in plain sight, and when no passage could be marked. */
      email_stopped_visible: EntryWords;
      email_stopped_whole: EntryWords;
    };
  rule: Record<ActionRule, string>;
  desk: {
    title: string;
    question: Record<ActionKind, string>;
    yes: Record<ActionKind, string>;
    no: Record<ActionKind, string>;
    to: string;
    quiet: string;
    quietNote: string;
    saidYes: string;
    saidNo: string;
    failed: string;
    nothingSent: string;
    startOver: string;
    again: string;
  };
  failure: Record<Failure, string>;
  record: { title: string; text: string; entry: string; all: string };
}

export function stringsFor(locale: Locale): Strings {
  return locale === "ar" ? ar : en;
}

/** "a", "a and b", "a, b and c". */
export function listed(items: string[], { comma, and }: { comma: string; and: string }): string {
  const last = items.at(-1) ?? "";
  return items.length < 2 ? last : items.slice(0, -1).join(comma) + and + last;
}

export function fill(text: string, places: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (whole, place: string) => String(places[place] ?? whole));
}
