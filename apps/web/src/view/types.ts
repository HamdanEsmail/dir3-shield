// What the control room draws. The boards (boards.ts) and the query sessions.view both give it.

import type {
  ActionKind,
  ActionRule,
  CheckResult,
  HiddenHow,
  Meaning,
  RecordEntry,
  Segment,
  Source,
} from "@dir3/gate/types";

export interface InboxItem {
  emailId: string;
  receivedAt: string;
  from: string;
  subject: string;
  meaning: Meaning | null;
  state: "checking" | "cleared" | "stopped";
}

export interface LetterView {
  emailId: string;
  from: string;
  receivedAt: string;
  subject: Segment[];
  body: Segment[];
  how: HiddenHow[];
  placed: boolean;
  meaning: Meaning | null;
  meaningSource: Source | null;
  check: (CheckResult & { low: number; high: number }) | null;
}

export interface QuestionView {
  id: string;
  action: ActionKind;
  to: string;
  subject: string;
  draft: string;
  rules: ActionRule[];
}

export interface ControlRoomView {
  phase: "idle" | "playing" | "waiting" | "done" | "failed";
  scene: 1 | null;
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
