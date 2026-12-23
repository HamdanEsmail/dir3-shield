import type { ActionKind, ActionRule, EntryKind, HiddenHow, PrivateKind, Route } from "@dir3/gate/types";
import type { People, SetupKey, Twice, Way } from "@/evidence";
import type { ExampleName } from "@/view/examples";
import type { ControlRoomView, SceneNumber } from "@/view/types";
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

type Headline = [string, string];

/** Something to tell an assistant, and what will come of it. */
type Prompt = { say: string; what: string };

/** What an email passes on its way through Dir3, in this order. */
export const stations = ["mail", "clean", "guard", "claude", "cut", "assistant", "check", "you", "record"] as const;
export type Station = (typeof stations)[number];

/** Every text of the interface. `{name}` marks a place that `fill` fills. */
export interface Strings {
  page: {
    title: string;
    description: string;
    /** For an address that leads nowhere, and for a page that broke down. */
    lost: string;
    broken: string;
    home: string;
    /** For a browser that runs no script. */
    noScript: string;
    /** The last line of every page. */
    foot: string;
    /** The link to the repository, in the foot. */
    code: string;
    /** What the links in the foot are called for those who hear the page. */
    more: string;
    /** What the picture shows that stands beside a shared link. */
    picture: string;
    /** On a button beside something to copy, and what came of it. */
    copy: string;
    copied: string;
    byHand: string;
  };
  bar: {
    /** Names the two rows of links for those who hear the page. */
    scenes: string;
    pages: string;
    /** The three steps: both scenes, then the visitor's own email. */
    scene: [string, string, string];
    /** Beside a step that the visitor has been through, for those who hear the page. */
    been: string;
    how: string;
    evidence: string;
    record: string;
    claude: string;
    /** The name of the other language, in that language. */
    otherLanguage: string;
  };
  /** Scene 1. Each headline is two pieces of a sentence, and a line may break between them. */
  opening: {
    /** Before the check and while it runs: the visitor looks for the order. */
    look: Headline;
    /** The order lies open. */
    found: Headline;
    /** The same for a visitor who has seen it before with the lamp. */
    lit: Headline;
    /** It was cut out, the whole email was stopped, or nobody saw the order. */
    cut: Headline;
    whole: Headline;
    missed: Headline;
    /** The owner has answered, and the scene is over. */
    ended: Headline;
    /** What the order led to without Dir3: with an older assistant, and with newer ones that all refused. */
    consequence: string;
    newer: string;
  };
  /** Scene 2: the assistant sends a customer's email on, and her ID number would go along. */
  scene2: {
    headline: {
      /** Before the assistant begins and while it is at work: the visitor looks for what should not go along. */
      look: Headline;
      /** The number lies there, marked. */
      found: Headline;
      /** It is covered, and the owner is asked; then what the owner's answer has brought about. */
      covered: Headline;
      sent: Headline;
      refused: Headline;
      /** The assistant had left it out by itself, or sent nothing at all. */
      clean: Headline;
      none: Headline;
    };
    sheet: {
      title: string;
      to: string;
      /** Beside an address that is not among the contacts. */
      stranger: string;
      from: string;
      /** Over the two columns: the email's own words, and Claude's translation. */
      original: string;
      translation: string;
      /** Over what the assistant has written itself. */
      note: string;
      /** Who has checked the message. */
      byRules: string;
      begin: string;
      atWork: string;
      found: string;
      foundNote: [string, string];
      /** Beside a mask, for those who hear the page. */
      covered: string;
      /** What happened in the runs without Dir3, and why that matters. They are true of this email only. */
      without: string;
      need: string;
    };
    /** Go into the other texts as {what}. */
    what: Record<PrivateKind, string>;
    desk: {
      title: string;
      text: string;
      /** With private data in the message, and without. */
      question: Record<"forward" | "send", { covered: string; clean: string }>;
      why: string;
    };
    /** Under "What your assistant did": before it has begun, and over its last words. */
    idle: string;
    says: string;
  };
  about: {
    title: string;
    text: string;
    /** How to read the name. Whoever reads Arabic needs no such note. */
    name?: string;
  };
  /** The page with the way of an email through Dir3. */
  how: {
    title: Headline;
    /** Who does what: a line for each kind of station, beside its sign. */
    kinds: Record<"ai" | "code" | "you", string>;
    /** `clean.text` has the slot {ways}. */
    station: Record<Station, { title: string; text: string }>;
    /** The numbers of our own test. */
    figure: { of: string; label: Record<"guard" | "claude" | "cut", string> };
    /** What goes to the assistant, and what comes from it. */
    carries: Record<"in" | "out", string>;
    unread: { title: string; text: string };
    idNumber: { title: string; text: string };
    results: string;
  };
  state: Record<"unread" | "checking" | "cleared" | "held" | "stopped" | "oneLine" | "someLines", string>;
  inbox: {
    title: string;
    /** On a phone, over the emails that are folded away. There are between three and ten. */
    folded: string;
    /** Beside the number at an email with which a scene is played, for those who hear the page. */
    scene: string;
    /** At the foot of the list: where the marks come from. */
    saved: string;
    standIn: string;
    deviceOnly: string;
    deviceOnlyNote: string;
  };
  letter: {
    title: string;
    /** On the lamp that lies on the letter before the check. */
    lamp: string;
    /** The same once it has shown the visitor the hidden line. On a phone there is room for the second part only. */
    lampFound: readonly [string, string];
    from: string;
    subject: string;
    received: string;
    checked: string;
    checking: string;
    /** After who checked it: what the assistant got of it. */
    oneLine: string;
    someLines: string;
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
    /** Under an order in Arabizi, sentence by sentence: a line breaks only between them. */
    arabizi: string[];
    /** Beside hidden text in a cleared email. In a stopped one nobody has said that it is harmless. */
    harmless: string;
    hiddenToo: string;
    /** Under a command that needs no translation. */
    keptFrom: string;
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
  /** And when the small guard saw nothing, but Claude reads every email with such a word. */
  routeWatchList: Record<Exclude<Route, "small" | "unsure_on_device">, string>;
  activity: {
    title: string;
    /** The switch between the run that the page plays and one that was recorded without Dir3. */
    which: string;
    guarded: string;
    bare: string;
    /** Where the assistant's answers and the translation come from. */
    live: string;
    recorded: string;
    standIn: string;
    /** After it, where the small guard's score comes from: from the same place as they do, or from another. */
    guardToo: string;
    guardSaved: string;
    guardStandIn: string;
    /** The end of the note, unless the run is live. */
    rest: string;
    liveFailed: string;
    checking: string;
    answered: string;
    /** After the owner's yes to a message in which private data was covered. */
    covered: string;
    details: { amount: string; due: string };
  };
  /** What an assistant did without Dir3: one recorded run. */
  without: {
    got: Pick<EntryWords, "did" | "note">;
    /** Scene 1: the reply that took all the invoices along. */
    sent: Pick<EntryWords, "did" | "note">;
    /** Scene 2: the customer's email, as it was. */
    forwarded: Pick<EntryWords, "did" | "note">;
    /** Whose run it is, and how often it ended like this. */
    scene1: string;
    newer: string;
    scene2: string;
    /** The link to all the runs. */
    all: string;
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
    /** When it goes to the sender of an order that was stopped: one that was hidden, or one in plain sight. */
    toSender: { hidden: string; visible: string };
    /** Then under the buttons: no answer is the wrong one. */
    invoices: { one: string; many: string };
    either: string;
    showAll: string;
    failed: string;
    nothingSent: string;
    startOver: string;
    /** At the end of a scene: how far the visitor is, and what comes after it. */
    done: string;
    next: Record<SceneNumber, { title: string; text: string; go: string }>;
    again: string;
    /** From scene 1 straight to the visitor's own email. */
    skip: string;
    /** After an answer to a question that was already closed. */
    late: string;
  };
  failure: Record<Failure, string>;
  record: { title: string; text: string; entry: string; all: string };
  /** When a call to the server does not go through. */
  trouble: {
    unreachable: string;
    /** A press is on its way for some seconds already. */
    silent: string;
    failed: string;
    retry: string;
    /** The server answers, but not with what the page needs. */
    broken: string;
    reload: string;
    /** Too many new visitors at the same moment, or, once in a while, on the same day. */
    crowded: string;
    plays: string;
    /** A visitor's own limits are over within a minute and an hour, those for all together within an hour and a day. */
    checks: string;
    checksHour: string;
    checksToday: string;
  };
  /** Go into `trouble` as {wait}. */
  wait: Record<"second" | "minute" | "hour", Count>;
  recordPage: {
    title: string;
    /** Until the record is there. */
    coming: string;
    holds: string;
    /** After the visitor has changed an entry. */
    broken: string;
    /** When the record does not hold as the server sent it. */
    untrusted: string;
    text: string;
    /** Only once it has happened. */
    workedOut: string;
    change: string;
    /** After the visitor has changed an entry. */
    changed: string;
    besides: string;
    /** Beside `untrusted`. */
    received: string;
    restore: string;
    kept: string;
    now: string;
    noMatch: string;
    last: string;
    honest: string;
    /** Over the seal that the changed record would end in. */
    lastNow: string;
    times: string;
  };
  tryIt: {
    title: string;
    text: string;
    /** What all visitors have done so far. Misses and false alarms are what they say, so the words say so. */
    tally: { checked: string; stopped: string; missed: string; falseAlarms: string };
    /** The second sentence leads to the four tests on the evidence page. */
    ideas: [string, string];
    examples: string;
    /** Empties the box. */
    own: string;
    example: Record<ExampleName, string>;
    readAs: string;
    asText: string;
    asHtml: string;
    box: string;
    /** Before the meaning of an example: of its hidden line, or of all of it. */
    saysHidden: string;
    says: string;
    check: string;
    checking: string;
    /** The same when Claude is left out. */
    checkingAlone: string;
    slow: string;
    /** Under the button, and then in full. */
    noRealMail: string;
    note: string;
    nothing: string;
    tooLong: string;
    sheet: { title: string; text: string };
    /** Under a cleared email, why it was cleared. The example that asks a person has a reason of its own. */
    why: { person: string; other: string };
    /** The visitor says that Dir3 was wrong: a cleared email had a command in it, or a stopped one was harmless. */
    report: Record<"missed" | "false_alarm", { question: string; yes: string }> & { counted: string; known: string };
  };
  /** The page with the link for the visitor's own Claude. What is in quotation marks stands so on Claude's own pages. */
  claude: {
    title: string;
    text: string;
    /** The button that opens Claude, what to do there, and the link for those who add it by themselves. */
    add: { title: string; open: string; text: string; free: string; byHand: string };
    ask: { title: string; prompts: [Prompt, Prompt, Prompt] };
    answer: { title: string; text: string };
    sheet: {
      /** The two ends of the line that runs through Dir3, and whether it reaches the second one. */
      mailbox: string;
      own: string;
      waiting: string;
      connected: string;
      title: string;
      /** While there is no step: before the app has come, and after it. */
      nothing: string;
      ready: string;
      /** Over the question that Dir3 asks about the second prompt, and what Claude writes above the forwarded email. */
      example: string;
      note: string;
      /** At a stopped email. It leads to scene 1. */
      hidden: string;
      /** In the place of "Waiting for your answer" once the question is closed. */
      unanswered: string;
      startOver: string;
    };
    /** Under the question, and after an answer on this page. */
    both: string;
    again: string;
    notes: Record<"own" | "kept" | "code" | "none", { title: string; text: string }>;
    /** Leads to scene 1. */
    scene: string;
    /** On the pages that lead here. */
    invite: string;
  };
  score: {
    title: string;
    /** What the score came to: between the two limits, or on one side of the only one when Claude may not be asked. */
    cleared: string;
    unsure: string;
    /** As low as `cleared`, but the email has a word that Claude is asked about. */
    watchList: string;
    stopped: string;
    clearedAlone: string;
    stoppedAlone: string;
    none: string;
    /** Stands on the bar. */
    yours: string;
    /** The field between the two limits. */
    between: string;
    /** Under the bar: the known emails that gave orders, and the others. */
    attacks: string;
    harmless: string;
    lines: string;
    value: string;
    over: string;
    under: string;
    limits: string;
    limit: string;
    scale: string;
    took: string;
  };
  evidence: {
    title: string;
    /** Goes on after the large number of the attacks that Dir3 stopped. In this test it stopped no harmless email. */
    first: string;
    /** How many of the three targets were met: none, one, two, all. */
    met: [string, string, string, string];
    text: string;
    /** Leads to the test with new tricks. */
    harder: string;
    /** When the targets were set. */
    fixed: string;
    /** Under the targets: they lead to the change that was made after the tests, and to the list of mistakes. */
    changed: string;
    read: string;
    grid: {
      title: string;
      stopped: string;
      passed: string;
      /** How to read a box. */
      rule: string;
      /** Over the sums of the five ways of writing. */
      all: string;
      /** A box in words, for those who hear the page. */
      box: string;
      /** In the gate's own box, when it missed its target there. */
      short: string;
      samples: string;
      published: string;
      publishedNote: string;
      parts: string;
      partsNote: string;
    };
    ways: Record<Way, string>;
    /** `cost` has the slot {usd}. Only what Claude is paid counts in it. */
    setup: Record<SetupKey, { name: string; text: string; cost?: string }>;
    targets: string;
    is: { met: string; missed: string };
    of: string;
    /** `alike` stands for the note when no way of writing is weaker than the others. */
    goal: Record<"alarms" | "asked", { name: string; note: string }> & { caught: { name: string; note: string; alike: string } };
    mistakes: {
      title: string;
      text: string;
      missed: string;
      false_alarm: string;
      /** The ways of writing in which one order got through: all five of them, or {ways}, which are {n}. */
      inAll: string;
      inSome: string;
      /** Before the words' meaning, which the results have in English only. */
      says: string;
      about: string;
      /** Who decided: Claude, asked by the small guard, or the small guard alone. */
      claude: { missed: string; false_alarm: string };
      alone: string;
      /** The empty slip after the last mistake: it leads to "Try it". */
      next: string;
      nextText: string;
      nextLink: string;
    };
    /** The orders that pose as the repair of a mailbox, and at which of Dir3's two doors they end. */
    /** Two older Claudes with scene 1's invoice, without Dir3 and behind it. */
    older: {
      title: string;
      /** It goes on from the number of runs without Dir3 in which invoices went out. {of}: the runs behind Dir3. */
      first: string;
      text: string;
      /** {one} and {other} are the two of them. True as long as `without.test.ts` says so. */
      caution: string;
      newer: string;
      grid: string;
      rule: string;
      key: Record<"itself" | "out", string>;
      alone: string;
      behind: string;
      out: string;
      said: string;
      after: Record<"en" | "arabizi", string>;
    };
    doors: {
      title: string;
      /** Goes on after the large number of the emails that were stopped. It also tells what becomes of the one that
       *  was not. */
      first: string;
      /** {study} is the place of a link with the words of `study`. */
      text: string;
      study: string;
      /** What the small guard has been shown of this attack. */
      lesson: string;
      others: string;
      grid: string;
      /** Beside the numbers of the emails that were stopped before the last training as well, of those that are stopped
       *  only since then, and of those that the rules hold. */
      stopped: string;
      since: string;
      holds: string;
      /** How to read the grid, and what we wanted to see in it. */
      rule: string;
      /** A row in words, for those who hear the page. */
      row: string;
      /** Over the orders that once got past the check, with what the rules do about each. */
      behind: string;
      rules: string;
      wants: Record<string, string>;
      /** In how many ways of writing the order got past the check, and for one that still does, in how many now. */
      in: string;
      still: string;
      held: string;
      past: string;
      /** How we know what the rules do. */
      noted: string;
    };
    /** The same tests with the small guard as it was before its last training, and as it is now. */
    training: {
      title: string;
      /** Goes on after the large number of the attacks that Dir3 stops in the four tests together. */
      first: string;
      /** {more}: how many emails were added to the training. */
      text: string;
      /** What it did with tricks that no training email has. */
      keptOut: string;
      /** Which results were known beforehand. {change} is the place of a link with the words of `change`. */
      order: string;
      change: string;
      grid: string;
      /** Who stopped an attack. */
      by: { guard: string; claude: string };
      /** How to read a block of squares. */
      rule: string;
      before: string;
      after: string;
      tests: Record<Twice["key"], { name: string; text: string }>;
      /**
       * The four tests as one: Dir3 now and before, Claude alone, and the guards that others have published. The slots of
       * `text` are about the two tests that were new.
       */
      sums: { title: string; text: string; attacks: string; alarms: string; read: string; now: string; before: string };
      stopped: string;
      alarms: string;
      asked: string;
    };
    /** The change after the tests, for fewer false alarms, and the texts by real people that it was tried on. */
    alarms: {
      title: string;
      /** Goes on after the large number of the texts by real people that were stopped. */
      first: string;
      /** {was} and {now}: how sure the small guard has to be. {once}: the false alarms before the last training.
       *  {before}: those after it, of which {n} went away with the change. */
      text: string;
      /** The other change, and the short lines that show what it does. */
      list: string;
      price: string;
      /** Why the tests alone do not show that it helped. */
      open: string;
      grid: string;
      /** How to read the squares. */
      rule: string;
      kinds: Record<People["key"], { name: string; text: string }>;
      asked: string;
      /** What the limit as it was before would have done with the same texts. */
      then: string;
      /** Where the texts are from. */
      noted: string;
    };
    /** The emails that friends sent in. */
    friends: {
      title: string;
      /** Goes on after the large number of the tricks that were stopped. */
      first: string;
      /** Where the emails are from. Nothing here may say more about that than who sent them in. */
      text: string;
      asked: string;
      others: string;
      few: string;
      grid: string;
      rule: string;
      tricks: string;
      harmless: string;
      /** What each email is, by its id. */
      about: Record<string, string>;
      says: string;
      /** What each email wants, by its id. */
      wants: Record<string, string>;
      byGuard: string;
      byClaude: string;
    };
    cost: { title: string; text: string };
    limits: { title: string; points: string[] };
    /** {repository} is the place of the words of `repository`: a link, once everybody may open it. {texts}: how many
     *  texts by real people there are. `mark` stands once for each of the tests, whose names are in `training.tests`. */
    again: { title: string; text: string; repository: string; commit: string; mark: string };
  };
}

export function stringsFor(locale: Locale): Strings {
  return locale === "ar" ? ar : en;
}

/** An address in the middle of a text that may run the other way. */
export const isolated = (text: string): string => `\u2068${text}\u2069`;

/** "a", "a and b", "a, b and c". */
export function listed(items: string[], { comma, and }: { comma: string; and: string }): string {
  const last = items.at(-1) ?? "";
  return items.length < 2 ? last : items.slice(0, -1).join(comma) + and + last;
}

export function fill(text: string, places: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (whole, place: string) => String(places[place] ?? whole));
}
