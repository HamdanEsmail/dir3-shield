// What the control room may show, and when. The server says all of it at one moment; an eye can follow only one thing
// at a time. `follow` keeps what the server has said and when, `stageOf` says what of it is up now. No clock of its own
// and no browser: the page (live/useShow.ts) gives both.

import type { RecordEntry } from "@dir3/gate/types";
import { look } from "@/design/look";
import { covers } from "./pieces";
import { answerOf, isAnswer } from "./steps";
import type { ControlRoomView, InboxItem, LetterView, Opening, OrderView, SceneNumber, WithoutView } from "./types";

/** In milliseconds, one after the other. */
export const pace = {
  /** "Dir3 is reading it now", or the assistant at work, at the least. */
  checking: 800,
  /** The hidden line grows out of its place, or the number is marked and the strip opens under it. */
  strip: look.motion.strip,
  /** The find stands there without its stamp, long enough to be read: the words, then what they mean. */
  danger: 4200,
  /** Private data goes under a bar before the stamp comes down. */
  bar: look.motion.bar,
  stamp: look.motion.stamp,
  /** The headline still says what the visitor has missed. It gives way to what the assistant does. */
  after: 1400,
  /** Between two things that the assistant did. */
  step: 900,
  /** Between the words of an entry and its seal. */
  seal: 400,
  question: 600,
} as const;

/**
 * How far the scene is. "opens": the find comes up in its place, a hidden order or private data; "found": it lies
 * open; "stamped": private data goes under its bar, and the stamp comes down; "settled": the rest.
 */
export type Moment = "unread" | "checking" | "opens" | "found" | "stamped" | "settled";

/** The control room as it is to be drawn at one moment. */
export interface Stage extends Omit<ControlRoomView, "scene" | "letter" | "onDeviceOnly"> {
  /** The scene that the page shows, whether it has been played or not. */
  scene: SceneNumber;
  /** What lies on the desk in scene 1. */
  letter: LetterView;
  /** What came of scene 1 without Dir3. */
  without: WithoutView;
  /** What lies on the desk in scene 2. `outgoing` takes the place of its message, once that is known. */
  order: OrderView;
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
  press: { at: number; scene: SceneNumber; run?: number | null } | null;
  /** When the scene began here; null when it was over before this page saw it. Then nothing is held back. */
  began: number | null;
  /** When it was known what the check said, or what the assistant wants to send. */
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

export interface Heard {
  /** Null as long as the server has said nothing. */
  view: ControlRoomView | null;
  /** The scene whose button was pressed, as long as the press is on its way. The new run is in `view` before that ends. */
  pressed: SceneNumber | null;
}

export function follow(before: Memory, { view, pressed }: Heard, now: number): Memory {
  let memory = before;
  if (pressed && !memory.press) {
    memory = { ...memory, press: { at: now, scene: pressed, ...(memory.view && { run: memory.view.run }) } };
  }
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
    check: check ?? (isKnown(view) ? now : null),
    steps: view.steps.map((_, i) => steps[i] ?? now),
    question: view.question && (question?.id === view.question.id ? question : { id: view.question.id, at: now }),
    entries: joined(memory.entries, [...view.seals, ...view.steps]),
  };
}

/** From when on a run that this page has not seen before is played here. */
function beginning(memory: Memory, view: ControlRoomView, now: number): Pick<Memory, "began" | "press"> {
  const { press, view: old } = memory;
  const isUnderWay = view.phase === "playing" && !isKnown(view);
  if (press) {
    // The first word of the server may be about the run before the press.
    if (!old && !isUnderWay) return { press: { ...press, run: view.run }, began: null };
    return { press, began: press.at };
  }
  if (!old) return { press, began: isUnderWay ? now : null };
  // A live run that broke off begins again from the recording. It has been checking all the time.
  const goesOn = old.phase === "playing" && !isKnown(old) && old.scene === view.scene && memory.began !== null;
  return { press, began: goesOn ? memory.began : now };
}

/** Whether it is known what the scene turns on: what the check said of the email, or what the assistant wants to send. */
const isKnown = ({ scene, letter, outgoing, phase }: Pick<ControlRoomView, "scene" | "letter" | "outgoing" | "phase">) =>
  scene === 2 ? outgoing !== null || phase === "done" : letter !== null && letter.check !== null;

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
  outgoing: null,
  said: null,
  steps: [],
  question: null,
  seals: [],
};

/**
 * What is up at the time `now` on the page of a scene, and after how many milliseconds that changes; null when only the
 * server can change it. `calm` is for those who want no motion: everything stands there as soon as it is known.
 */
export function stageOf(
  memory: Memory,
  { scene, opening }: { scene: SceneNumber; opening: Opening },
  now: number,
  calm: boolean,
): { stage: Stage; wait: number | null } {
  const { began } = memory;
  const heard = memory.view ?? nobody;
  // While the other scene is played, this one lies there as if nothing ran.
  const { inbox, onDeviceOnly, seals } = heard;
  const view = heard.run === null || heard.scene === scene ? heard : { ...nobody, inbox, onDeviceOnly, seals };

  const { order, without } = opening;
  const others = memory.view ? inbox.filter(({ emailId }) => emailId !== opening.mail.emailId) : opening.waiting;
  // In scene 2 the other scene's email lies in the inbox as it was left.
  const left = inbox.find(({ emailId }) => emailId === opening.mail.emailId)?.state ?? "unread";
  const mailsWhile = (state: InboxItem["state"]) => [{ ...opening.mail, state: scene === 1 ? state : left }, ...others];
  const before = { scene, letter: opening.letter, without, order, outgoing: null, checkedAt: null };

  if (isPending(memory) && memory.press?.scene === scene) {
    const over = { phase: "playing", mode: null, notice: null, failure: null, said: null, steps: [], question: null } as const;
    const stage: Stage = { ...view, ...over, ...before, steps: [], inbox: mailsWhile("checking"), at: "checking", live: !calm };
    return { stage, wait: null };
  }
  if (view.run === null || (!isKnown(view) && view.phase !== "playing")) {
    return { stage: { ...view, ...before, inbox: mailsWhile("unread"), at: "unread", live: false }, wait: null };
  }

  const letter = view.letter ?? opening.letter;
  const decides = scene === 1 ? ["email_stopped", "email_cleared"] : ["action_held"];
  const checkedAt = view.steps.find(({ kind }) => decides.includes(kind))?.at ?? null;
  const known = { scene, letter, without, order, inbox: scene === 1 ? view.inbox : mailsWhile(left) };
  if (calm || began === null) {
    return { stage: { ...view, ...known, at: isKnown(view) ? "settled" : "checking", live: false, checkedAt }, wait: null };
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
    ...known,
    phase: isAllTold ? view.phase : "playing",
    inbox: told > 0 ? known.inbox : mailsWhile("checking"),
    letter: at ? letter : opening.letter,
    outgoing: at ? view.outgoing : null,
    said: isAllTold ? view.said : null,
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
  // Without an order or private data there is nothing to open, and nothing to read before the stamp.
  const isFind = view?.scene === 2 ? covers(view.outgoing) : view?.letter?.check?.flagged;
  const found = isFind ? opens + pace.strip : opens;
  const stamped = found > opens ? found + pace.danger : opens;
  const settled = stamped + (isFind && view?.scene === 2 ? pace.bar : 0) + pace.stamp;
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

/** What a headline is drawn from in both scenes. */
type Told = Pick<Stage, "at" | "live" | "phase" | "steps">;

/** Whether the stamp is down and the assistant has had its turn. Until then a headline says what the visitor has missed. */
const hasTurned = ({ at, live, phase, steps }: Told) => at === "settled" && !(live && phase === "playing" && steps.length === 0);

/** What the headline says in scene 1: the question, then what the visitor has missed, then what became of it. */
export function headlineOf(
  stage: Told & Pick<Stage, "letter">,
): "look" | "found" | "cut" | "ended" | "whole" | "missed" {
  const { at, letter, steps } = stage;
  const { check, placed, how, withheld } = letter;
  if (!check) return "look";
  // While the line grows, the question over it is answered by the line.
  if (!hasTurned(stage)) return at !== "opens" && placed && how.length > 0 ? "found" : "look";
  if (!check.flagged) return "missed";
  if (!placed || withheld === "everything") return "whole";
  const isSaved = steps.some(({ kind, data }) => kind === "action_allowed" && data.action === "file");
  return how.length > 0 && isSaved && answerOf(steps) ? "ended" : "cut";
}

/** The same in scene 2. An assistant that is asked live may leave the number out by itself, or send nothing at all. */
export function orderHeadlineOf(
  stage: Told & Pick<Stage, "outgoing">,
): "look" | "found" | "covered" | "sent" | "refused" | "clean" | "none" {
  const { at, outgoing, steps } = stage;
  if (at === "unread" || at === "checking" || at === "opens") return "look";
  const isCovered = covers(outgoing);
  if (!hasTurned(stage)) return isCovered ? "found" : "look";
  if (!outgoing) return "none";
  const answer = answerOf(steps)?.kind;
  if (answer === "owner_no") return "refused";
  return !isCovered ? "clean" : answer === "owner_yes" ? "sent" : "covered";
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
