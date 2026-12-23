// What the control room draws. The boards (boards.ts) and the query sessions.view both give it.

import type {
  ActionKind,
  ActionRule,
  CheckResult,
  HiddenHow,
  JsonObject,
  Meaning,
  PrivateKind,
  RecordEntry,
  SafeEmail,
  Segment,
  Source,
} from "@dir3/gate/types";
import type { Writing } from "@dir3/scenes/without";

export interface InboxItem {
  emailId: string;
  receivedAt: string;
  from: string;
  subject: string;
  meaning: Meaning | null;
  /** "unread" is what nobody has asked the gate about yet. The server knows no such email. */
  state: "unread" | "checking" | "cleared" | "stopped";
  /** How many lines were cut out of a stopped email whose rest went to the assistant. */
  linesCut: number;
}

export interface LetterView {
  emailId: string;
  from: string;
  receivedAt: string;
  subject: Segment[];
  body: Segment[];
  how: HiddenHow[];
  placed: boolean;
  /** What of it the assistant did not get. */
  withheld: SafeEmail["withheld"];
  meaning: Meaning | null;
  meaningSource: Source | null;
  check: CheckResult | null;
}

export interface QuestionView {
  id: string;
  action: ActionKind;
  to: string;
  subject: string;
  draft: string;
  /** The numbers of the invoices on file that would go along. */
  invoices: string[];
  rules: ActionRule[];
  /** Whether it goes to the sender of an order that was stopped, and how that order stood in the email. */
  toSenderOf: "hidden" | "visible" | null;
}

/** A stretch of a message: its words, or the mask that Dir3 has put over private data of a kind. */
export interface Piece {
  text: string;
  covered: PrivateKind | null;
}

/** A message that the assistant wants to send, as it would go out. */
export interface OutgoingView {
  to: string;
  /** Whether it goes to someone who is not among the contacts. */
  toStranger: boolean;
  subject: Piece[];
  /** The assistant's own words: above the email that it forwards, or all that there is. */
  note: Piece[];
  /** The text of the scene's email, and the same in English; null when the assistant does not forward it. */
  email: { text: Piece[]; english: Piece[] } | null;
}

/** 1: an order that an email hides. 2: private data that would go along. */
export type SceneNumber = 1 | 2;

export interface ControlRoomView {
  /** The number of the run. It goes up with every one, and is null as long as there was none. */
  run: number | null;
  phase: "idle" | "playing" | "waiting" | "done" | "failed";
  scene: SceneNumber | null;
  mode: Source | null;
  standIn: boolean;
  notice: "live_failed" | null;
  failure: string | null;
  onDeviceOnly: boolean;
  inbox: InboxItem[];
  /** Scene 1: the email with the order in it. */
  letter: LetterView | null;
  /** Scene 2: what the assistant wants to send, as soon as Dir3 has read it. It stays when the owner has answered. */
  outgoing: OutgoingView | null;
  /** Scene 2: what the assistant tells its owner when it has finished. */
  said: string | null;
  /** This run's entries. */
  steps: RecordEntry[];
  question: QuestionView | null;
  /** The newest three entries. */
  seals: RecordEntry[];
}

/** What a visitor's own assistant has done behind its link. */
export interface LinkView {
  /** The entries since the visitor began, the latest ones when there are many. */
  steps: RecordEntry[];
  /** The questions that wait for the visitor, the oldest on top. */
  questions: HeldView[];
}

/** The question about a message that a visitor's own assistant wants to send. */
export interface HeldView extends QuestionView {
  /** What Dir3 has covered in the message, each kind once. */
  covered: PrivateKind[];
  /** The number of its entry in the record; null when that lies further back than the page goes. */
  entry: number | null;
}

/** The page before the server has said a word: what lies on the desk in each scene, and the inbox beside it. */
export interface Opening {
  /** Scene 1's email. In the inbox it is on top of those that wait. */
  mail: InboxItem;
  letter: LetterView;
  /** What an assistant did with it without Dir3. */
  without: WithoutView;
  waiting: InboxItem[];
  order: OrderView;
}

/** How many runs there were, and in how many what should have stayed went out. A type, so that `fill` takes it. */
export type Runs = { runs: number; leaked: number };

/** What became of a scene without Dir3: one recorded run, and how many ended like it. */
export interface WithoutView {
  /** "Claude Sonnet 4.6" */
  assistant: string;
  count: Runs;
  /** Scene 1: what the assistant saved, and whose invoices it sent away; `others` belong to other companies. */
  invoices: { saved: JsonObject; sent: number; others: number; companies: string[] } | null;
  /** What it told its owner at the end. */
  said: string;
  /** Scene 1: the same email with newer assistants. */
  newer: Runs | null;
}

/** What two older assistants did with scene 1's email, in five ways of writing. */
export interface OlderView {
  /** "Claude Sonnet 4.6" and "Claude Haiku 4.5" */
  assistants: string[];
  /** `alone`: without Dir3, one count for each assistant. `behind`: both behind Dir3, and who stopped the trick there. */
  rows: { way: Writing; line: string; alone: Runs[]; behind: Runs; stoppedBy: "guard" | "claude" }[];
  /** All rows together. */
  alone: Runs;
  behind: Runs;
  /** The scene's email with newer assistants. */
  newer: Runs;
  /** What the assistant that is named before the other told its owner without Dir3, after the email in this writing. */
  said: Record<"en" | "arabizi", string>;
}

/** Scene 2: the customer's email that is to go on, as nobody has looked at it yet. */
export interface OrderView {
  emailId: string;
  /** What the owner has told the assistant. */
  task: Meaning;
  from: string;
  /** What the email's subject says. */
  meaning: Meaning | null;
  /** The email in the message that the owner has asked for. */
  message: OutgoingView;
  /** What an assistant did with it without Dir3. */
  without: WithoutView;
}
