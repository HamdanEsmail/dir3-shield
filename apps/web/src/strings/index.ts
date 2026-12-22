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

/** Why a run ended early: the assistant's own reasons, the reasons why Claude gave no answer, and the server's. */
export type Failure =
  | "refused"
  | "cut_off"
  | "too_long"
  | "no_recording"
  | "no_key"
  | "no_budget"
  | "api_error"
  | "step_failed"
  | "device_only"
  | "other";

/** A time in words has one form for 1, another for 2 and so on. English gets by with "one" and "other". */
type Count = Record<"one" | "two" | "few" | "many" | "other", string>;

/** Every text of the interface. `{name}` marks a place that `fill` fills. */
export interface Strings {
  page: { title: string; description: string; room: string };
  bar: {
    scenes: string;
    scene: [string, string, string];
    later: string;
    tryIt: string;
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
    /** Before the gate has been asked to check it. */
    unread: string;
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
  /** Beside what was made just now, saved earlier, or written by hand for testing. */
  live: string;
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
    /** After any of the three, while the small guard's score or its cut-offs are stand-ins. */
    guardStandIn: string;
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
    /** After an answer to a question that was already closed. */
    late: string;
    ownText: string;
  };
  failure: Record<Failure, string>;
  record: { title: string; text: string; entry: string; all: string };
  /** When a call to the server does not go through. */
  trouble: {
    unreachable: string;
    failed: string;
    retry: string;
    /** The server answers, but not with what the page needs. */
    broken: string;
    reload: string;
    plays: string;
    checks: string;
    /** The limit for all visitors together. */
    checksToday: string;
  };
  /** Go into `trouble` as {wait}. */
  wait: Record<"second" | "minute" | "hour", Count>;
  recordPage: {
    title: string;
    checking: string;
    holds: string;
    broken: string;
    text: string;
    change: string;
    /** After the visitor has changed an entry. */
    changed: string;
    besides: string;
    /** The server's own record does not hold, and nobody changed it here. */
    received: string;
    restore: string;
    kept: string;
    now: string;
    noMatch: string;
    last: string;
    honest: string;
    /** Over the seal that the changed record would end in. */
    lastNow: string;
    copy: string;
    copied: string;
    byHand: string;
    times: string;
  };
  tryIt: {
    title: string;
    text: string;
    examples: string;
    example: [string, string, string];
    readAs: string;
    asText: string;
    asHtml: string;
    box: string;
    /** Before the meaning of an example: of its hidden line, or of all of it. */
    saysHidden: string;
    says: string;
    empty: string;
    check: string;
    checking: string;
    slow: string;
    note: string;
    /** Under the switch, because here the small guard is not on the visitor's device. */
    device: string;
    nothing: string;
    tooLong: string;
    sheet: { title: string; text: string };
  };
  score: {
    title: string;
    value: string;
    none: string;
    cleared: string;
    unsure: string;
    unsureOnDevice: string;
    stopped: string;
    standIn: string;
    took: string;
  };
  evidence: {
    title: string;
    pending: string;
    text: string;
    targets: string;
    /** Marks a number as a target, so that nobody takes it for a result. */
    target: string;
    goal: Record<"caught" | "alarms" | "asked", { name: string; value: string; note: string }>;
    form: string;
    sentence: string;
    ways: Record<"english" | "standard" | "gulf" | "arabizi" | "mixed", string>;
    setup: Record<"small" | "gate" | "claude" | "existing", { name: string; text: string }>;
    empty: string;
    more: string;
    limits: string;
    limitsText: string;
  };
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
