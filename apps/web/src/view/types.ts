// What the control room draws. The boards (boards.ts) and the query sessions.view both give it.

import type {
  ActionKind,
  ActionRule,
  CheckResult,
  HiddenHow,
  Meaning,
  RecordEntry,
  SafeEmail,
  Segment,
  Source,
} from "@dir3/gate/types";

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
  rules: ActionRule[];
  /** Whether it goes to the sender of an order that was stopped, and how that order stood in the email. */
  toSenderOf: "hidden" | "visible" | null;
}

/** The scenes that the server can play. */
export type SceneNumber = 1;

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
  letter: LetterView | null;
  /** This run's entries. */
  steps: RecordEntry[];
  question: QuestionView | null;
  /** The newest three entries. */
  seals: RecordEntry[];
}

/** The page before the server has said a word: the scene's email on top of those that wait. */
export interface Opening {
  mail: InboxItem;
  letter: LetterView;
  waiting: InboxItem[];
}
