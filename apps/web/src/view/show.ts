// What the control room may show, and when. The server says all of it at one moment; an eye can follow only one thing
// at a time. `follow` keeps what the server has said and when, `stageOf` says what of it is up now. No clock of its own
// and no browser: the page (live/useShow.ts) gives both.

import type { RecordEntry } from "@dir3/gate/types";
import { look } from "@/design/look";
import { isAnswer } from "./steps";
import type { ControlRoomView, InboxItem, LetterView, Opening } from "./types";

/** In milliseconds, one after the other. */
export const pace = {
  /** "Dir3 is reading it now", at the least. */
  checking: 800,
  /** The hidden line grows out of its place. */
  strip: look.motion.strip,
  /** The danger stands there alone, long enough to be read. */
  danger: 2200,
  stamp: look.motion.stamp,
  after: 500,
  /** Between two things that the assistant did. */
  step: 900,
  /** Between the words of an entry and its seal. */
  seal: 400,
  question: 600,
} as const;

/**
 * How far the scene is. "opens": the hidden order grows out of its place; "found": it lies open; "stamped": the stamp
 * comes down; "settled": the rest.
 */
export type Moment = "unread" | "checking" | "opens" | "found" | "stamped" | "settled";

/** The control room as it is to be drawn at one moment. */
export interface Stage extends Omit<ControlRoomView, "letter" | "onDeviceOnly"> {
  letter: LetterView;
  /** Null until the server has said how the switch stands. */
  onDeviceOnly: boolean | null;
  at: Moment;
  /** Whether things come one after the other before the visitor's eyes. */
  live: boolean;
  /** The time on the stamp. The entry that has it comes later. */
  checkedAt: string | null;
}

/** What the page has heard, and when. The times are those of the page's own clock. */
export interface Memory {
  view: ControlRoomView | null;
  /** A press on the button that the server has not answered. `run` is the run before it, unless that is not known. */
  press: { at: number; run?: number | null } | null;
  /** When the scene began here; null when it was over before this page saw it. Then nothing is held back. */
  began: number | null;
  check: number | null;
  /** One time for each of the run's entries. */
  steps: readonly number[];
  question: { id: string; at: number } | null;
  /** All that this page has seen of the record. */
  entries: readonly RecordEntry[];
}

export const nothingHeard: Memory = {
  view: null,
  press: null,
  began: null,
  check: null,
  steps: [],
  question: null,
  entries: [],
};

/** For a page that has begun the scene and goes to the control room now: whatever run comes there is a new one. */
export const begunAt = (now: number): Memory => ({ ...nothingHeard, began: now });

export interface Heard {
  /** Null as long as the server has said nothing. */
  view: ControlRoomView | null;
  /** Whether a press on the button is on its way. The new run is in `view` before this turns false. */
  pressed: boolean;
}

export function follow(before: Memory, { view, pressed }: Heard, now: number): Memory {
  let memory = before;
  if (pressed && !memory.press) memory = { ...memory, press: { at: now, ...(memory.view && { run: memory.view.run }) } };
  if (view && view !== memory.view) memory = withView(memory, view, now);
  if (pressed || !memory.press) return memory;
  // When nothing came of the press, what was there stands there again, and nobody has to watch it twice.
  return { ...memory, press: null, ...(isPending(memory) && { began: null }) };
}

function withView(memory: Memory, view: ControlRoomView, now: number): Memory {
  const isNew = memory.view?.run !== view.run;
  const { check, steps, question } = isNew ? nothingHeard : memory;
  return {
    ...memory,
    ...(isNew && beginning(memory, view, now)),
    view,
    check: check ?? (isChecked(view) ? now : null),
    steps: view.steps.map((_, i) => steps[i] ?? now),
    question: view.question && (question?.id === view.question.id ? question : { id: view.question.id, at: now }),
    entries: joined(memory.entries, [...view.seals, ...view.steps]),
  };
}

/** From when on a run that this page has not seen before is played here. */
function beginning(memory: Memory, view: ControlRoomView, now: number): Pick<Memory, "began" | "press"> {
  const { press, view: old } = memory;
  const isUnderWay = view.phase === "playing" && !isChecked(view);
  if (press) {
    // The first word of the server may be about the run before the press.
    if (!old && !isUnderWay) return { press: { ...press, run: view.run }, began: null };
    return { press, began: press.at };
  }
  if (!old) return { press, began: memory.began ?? (isUnderWay ? now : null) };
  // A live run that broke off begins again from the recording. It has been checking all the time.
  const goesOn = old.phase === "playing" && !isChecked(old) && memory.began !== null;
  return { press, began: goesOn ? memory.began : now };
}

const isChecked = ({ letter }: ControlRoomView) => letter !== null && letter.check !== null;

/** Whether the server has not yet answered the press: what `view` holds is over. */
const isPending = ({ press, view }: Memory) => press !== null && (!view || view.run === press.run);

function joined(known: readonly RecordEntry[], more: readonly RecordEntry[]): RecordEntry[] {
  const newest = (entries: readonly RecordEntry[]) => Math.max(0, ...entries.map(({ n }) => n));
  // A record only ever grows. One that is shorter is another one.
  const all = newest(more) < newest(known) ? more : [...known, ...more];
  return [...new Map(all.map((entry) => [entry.n, entry])).values()].sort((a, b) => a.n - b.n);
}

const nobody: Omit<ControlRoomView, "onDeviceOnly"> & Pick<Stage, "onDeviceOnly"> = {
  run: null,
  phase: "idle",
  scene: null,
  mode: null,
  standIn: false,
  notice: null,
  failure: null,
  onDeviceOnly: null,
  inbox: [],
  letter: null,
  steps: [],
  question: null,
  seals: [],
};

/**
 * What is up at the time `now`, and after how many milliseconds that changes; null when only the server can change it.
 * `calm` is for those who want no motion: everything stands there as soon as it is known.
 */
export function stageOf(memory: Memory, opening: Opening, now: number, calm: boolean): { stage: Stage; wait: number | null } {
  const { began } = memory;
  const view = memory.view ?? nobody;
  const others = memory.view ? view.inbox.filter(({ emailId }) => emailId !== opening.mail.emailId) : opening.waiting;
  const withMail = (state: InboxItem["state"]) => [{ ...opening.mail, state }, ...others];

  if (isPending(memory) || (!memory.view && began !== null)) {
    const over = { phase: "playing", mode: null, notice: null, failure: null, steps: [], question: null } as const;
    const stage: Stage = { ...view, ...over, steps: [], inbox: withMail("checking"), letter: opening.letter, at: "checking", live: !calm, checkedAt: null };
    return { stage, wait: null };
  }
  if (!view.letter || (!view.letter.check && view.phase !== "playing")) {
    const stage: Stage = { ...view, inbox: withMail("unread"), letter: opening.letter, at: "unread", live: false, checkedAt: null };
    return { stage, wait: null };
  }

  const { letter } = view;
  const checkedAt = view.steps.find(({ kind }) => kind === "email_stopped" || kind === "email_cleared")?.at ?? null;
  if (calm || began === null) {
    return { stage: { ...view, letter, at: letter.check ? "settled" : "checking", live: false, checkedAt }, wait: null };
  }

  const times = timesOf(memory, began);
  const isOver = (time: number) => time <= now;
  const at = times && (["settled", "stamped", "found", "opens"] as const).find((moment) => isOver(times[moment]));
  const told = times ? times.told.filter(isOver).length : 0;
  const isAllTold = times !== null && isOver(Math.max(times.settled, ...times.told, times.asked ?? 0));
  // An entry comes without its seal, and no seal before the one that it hangs on.
  const unsealed = view.steps[times ? times.sealed.filter(isOver).length : 0];
  const stage: Stage = {
    ...view,
    phase: isAllTold ? view.phase : "playing",
    inbox: told > 0 ? view.inbox : withMail("checking"),
    letter: at ? letter : opening.letter,
    steps: view.steps.slice(0, told),
    question: isAllTold ? view.question : null,
    seals: lastInRow(memory.entries.filter(({ n }) => !unsealed || n < unsealed.n)),
    at: at ?? "checking",
    live: true,
    checkedAt: at ? checkedAt : null,
  };
  const coming = times ? [times.opens, times.found, times.stamped, times.settled, ...times.told, ...times.sealed, times.asked ?? 0] : [];
  const next = Math.min(...coming.filter((time) => !isOver(time)));
  return { stage, wait: next === Infinity ? null : next - now };
}

/** When each thing comes up; null while the check is not back. Nothing is up before the server has said it. */
function timesOf({ view, check, steps, question }: Memory, began: number) {
  if (check === null) return null;
  const opens = Math.max(began + pace.checking, check);
  // Without an order there is nothing to open, and nothing to read before the stamp.
  const found = view?.letter?.check?.flagged ? opens + pace.strip : opens;
  const stamped = found > opens ? found + pace.danger : opens;
  const settled = stamped + pace.stamp;
  const told: number[] = [];
  for (const [i, entry] of (view?.steps ?? []).entries()) {
    // An answer comes after its question, and the owner may be quicker than the next step would be.
    const gap = isAnswer(entry) ? pace.question : pace.step;
    told.push(Math.max(steps[i]!, i > 0 ? told[i - 1]! + gap : settled + pace.after));
  }
  const sealed = told.map((time) => time + pace.seal);
  const asked = question && Math.max(question.at, (told.at(-1) ?? settled) + pace.question);
  return { opens, found, stamped, settled, told, sealed, asked };
}

/** The newest three entries, as far as each one follows the one before it. */
function lastInRow(entries: readonly RecordEntry[]): RecordEntry[] {
  const three = entries.slice(-3);
  return three.slice(Math.max(0, three.findLastIndex(({ n }, i) => i > 0 && three[i - 1]!.n !== n - 1)));
}

/** What the headline says: the question, then what the visitor has missed, then how it ended. */
export function headlineOf({ at, letter }: Pick<Stage, "at" | "letter">): "look" | "found" | "cut" | "whole" | "missed" {
  const { check, placed, how, withheld } = letter;
  if (!check) return "look";
  // While the line grows, the question over it is answered by the line.
  if (at !== "settled") return at !== "opens" && placed && how.length > 0 ? "found" : "look";
  if (!check.flagged) return "missed";
  return !placed || withheld === "everything" ? "whole" : "cut";
}

/** An answer of the owner that this page has sent. */
export interface Answered {
  run: number | null;
  questionId: string;
  /** Whether the question was closed by then. */
  late: boolean;
}

/** Whether what is said of an answer still belongs to what is up: its question, or its run while no other one is asked. */
export const isAbout = ({ run, questionId }: Answered, stage: Pick<Stage, "run" | "question">): boolean =>
  run === stage.run && (!stage.question || stage.question.id === questionId);

/** A clock that stands still while nobody looks, so that nothing is over when a visitor comes back to the page. */
export function stopwatch(time: () => number, isWatched: () => boolean) {
  let spent = 0;
  let since = isWatched() ? time() : null;
  const now = () => spent + (since === null ? 0 : time() - since);
  return {
    now,
    /** For every moment at which the page comes up or goes away. */
    turn() {
      spent = now();
      since = isWatched() ? time() : null;
    },
  };
}
