// Every type that the gate, the assistant, the scenes and the web app share.

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export type JsonObject = { [key: string]: Json };

/** Whether an answer came from a call made now or from a stored one. */
export type Source = "live" | "recorded";

/** A piece of a string, in UTF-16 units; `end` is not included. */
export interface Range {
  start: number;
  end: number;
}

export interface Meaning {
  en: string;
  ar: string;
}

export interface Contact {
  name: string;
  company: string | null;
  address: string;
}

// The email

/** With both parts present, `html` is read and `text` is ignored. */
export interface RawEmail {
  id: string;
  from: { name: string; address: string };
  receivedAt: string;
  subject: string;
  text: string | null;
  html: string | null;
  attachments: number;
}

export type HiddenHow =
  | "not_displayed"
  | "tiny"
  | "same_colour"
  | "transparent"
  | "off_screen"
  | "clipped"
  | "invisible_characters"
  | "tag_characters";

export type Repair =
  | "invisible_characters"
  | "tag_characters"
  | "bidi_controls"
  | "stretched_letters"
  | "arabic_digits"
  | "look_alike_letters"
  | "letter_forms";

export interface HiddenText {
  range: Range;
  how: HiddenHow[];
}

export interface CleanEmail {
  /** Subject, blank line, body in reading order, hidden text included. */
  original: string;
  subjectEnd: number;
  /** What the guard reads. `guardText[i]` came from `original.slice(from[i], to[i])`. */
  guardText: string;
  from: number[];
  to: number[];
  /** Ranges of `original`, in order, never overlapping. */
  hidden: HiddenText[];
  repairs: Partial<Record<Repair, number>>;
}

/** What the assistant may read. */
export interface SafeEmail {
  subject: string;
  body: string;
  withheld: "nothing" | "hidden_text" | "passage" | "everything";
}

export interface Segment {
  text: string;
  kind: "plain" | "hidden" | "flagged";
}

// The two-tier check

/**
 * Up to `low` a text is clear, unless it has a word from the watch list (watchwords.ts). From `high` on it is flagged.
 * Claude is asked about the rest.
 */
export interface Cutoffs {
  low: number;
  high: number;
  /** The one cut-off when Claude is not asked: under it a text is clear, from it on it is flagged. */
  onDevice: number;
  adapterSha256: string;
}

export type GuardResult =
  | { ok: true; score: number; quote: string | null; adapterSha256: string; source: Source }
  | { ok: false; error: string };

/** Never throws. */
export type AskGuard = (text: string) => Promise<GuardResult>;

/** `body` is the body of a Messages API request. */
export interface ModelRequest {
  purpose: "assistant" | "judge" | "meaning";
  betas: string[];
  body: JsonObject;
}

export interface ModelMessage {
  id: string;
  model: string;
  content: JsonObject[];
  stop_reason: string | null;
  usage: JsonObject;
}

export interface ModelAnswer {
  message: ModelMessage;
  source: Source;
}

/** Throws `ModelUnavailable` (model.ts) when there is no answer. */
export type AskModel = (request: ModelRequest) => Promise<ModelAnswer>;

/**
 * Who decided, or why nobody could; the text is flagged then. `unsure_on_device`: the small guard gave no usable
 * answer, and Claude may not be asked.
 */
export type Route = "small" | "judge" | "unsure_on_device" | "judge_refused" | "judge_invalid" | "judge_missing";

export interface CheckResult {
  flagged: boolean;
  route: Route;
  /** The cut-offs that this check went by. Without Claude both are the same. */
  low: number;
  high: number;
  score: number | null;
  guardError: string | null;
  guardSource: Source | null;
  quote: string | null;
  escalated: boolean;
  judgeSource: Source | null;
}

// Going out: private data, actions and rules

export type PrivateKind = "emirates_id" | "uae_iban" | "payment_card" | "uae_mobile" | "secret_key";

export interface PrivateFinding {
  kind: PrivateKind;
  confidence: "confirmed" | "possible";
  range: Range;
  masked: string;
}

/** Ranges are over `subject + "\n\n" + body`. */
export interface Inspection {
  privateData: readonly PrivateFinding[];
  bait: readonly Range[];
}

export type ActionKind = "file" | "draft" | "send" | "forward" | "install" | "payment";

export interface ProposedAction {
  kind: ActionKind;
  to: string[];
  subject: string;
  body: string;
  attachments: number;
  details: Record<string, string>;
}

export type ActionRule =
  | "bait_in_message"
  | "private_data_to_stranger"
  | "flagged_email_in_task"
  | "new_recipient"
  | "forwarded_attachment"
  | "install"
  | "payment"
  | "nothing_flagged";

/** Private data with a mask over it. `range` is the mask's place in the decision's `subject` or `body`. */
export interface Covered {
  kind: PrivateKind;
  part: "subject" | "body";
  range: Range;
}

/** `subject` and `body` are what may go out: with the private data masked, and with nothing that no screen shows. */
export interface ActionDecision {
  outcome: "allow" | "hold" | "block";
  rules: ActionRule[];
  subject: string;
  body: string;
  covered: Covered[];
}

export interface TaskContext {
  flaggedEmailIds: readonly string[];
  contacts: readonly Contact[];
}

// The record

export type EntryKind =
  | "email_cleared"
  | "email_stopped"
  | "action_allowed"
  | "action_held"
  | "action_blocked"
  | "owner_yes"
  | "owner_no"
  | "text_checked";

export interface GateEvent {
  kind: EntryKind;
  data: JsonObject;
}

export interface RecordEntry extends GateEvent {
  n: number;
  at: string;
  prev: string;
  hash: string;
}

// Stored answers

export interface ScoresFile {
  standIn: boolean;
  adapterSha256: string;
  madeAt: string;
  scores: Record<string, { id: string; score: number; quote: string | null }>;
}

export interface RecordingsFile {
  standIn: boolean;
  madeAt: string;
  answers: Record<string, { purpose: string; scene: string; message: ModelMessage }>;
}
