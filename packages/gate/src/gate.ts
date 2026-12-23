// The gate as one object. `read` stands between the mailbox and the assistant, `act` between the assistant and the
// world. Both give an entry for the record.

import { cleanEmail } from "./clean.ts";
import { askJudge, askMeaning } from "./model.ts";
import { safeEmail, textLeft } from "./passages.ts";
import { placeQuote } from "./quote.ts";
import { sha256Hex } from "./record.ts";
import { decideAction, decideEmail } from "./rules.ts";
import { isBlank, withoutUnseen } from "./text.ts";
import { checkText, limitsOf } from "./two-tier.ts";
import type {
  ActionDecision,
  AskGuard,
  AskModel,
  CheckResult,
  CleanEmail,
  Cutoffs,
  EntryKind,
  GateEvent,
  Inspection,
  Meaning,
  ProposedAction,
  Range,
  RawEmail,
  SafeEmail,
  Source,
  TaskContext,
} from "./types.ts";

export interface GateOptions {
  guard: AskGuard;
  /** null: there is no Claude. What the guard may not decide alone is stopped then, and no meaning is given. */
  ask: AskModel | null;
  cutoffs: Cutoffs;
  /** No email may leave the device, so Claude is asked for nothing. */
  onDeviceOnly: boolean;
  /** Finds private data and bait in a message that would go out. Without it the rules go by the action alone. */
  inspect?: (text: string) => Inspection;
}

export interface Reading {
  clean: CleanEmail;
  check: CheckResult;
  /**
   * Where the order stands in `clean.original`, or null when nothing was flagged or nobody can say where it is. It has
   * a place also when more than that was found, and `safe` withholds everything.
   */
  place: Range | null;
  /** All that an assistant may get of the email. */
  safe: SafeEmail;
  /** What the order says, for the owner. */
  meaning: Meaning | null;
  meaningSource: Source | null;
  event: GateEvent;
}

export interface Gate {
  read(email: RawEmail): Promise<Reading>;
  /**
   * What may happen with an action. On "hold" it waits for the owner. What goes out is the decision's text, without
   * the private data and without anything that no screen shows.
   */
  act(action: ProposedAction, task: TaskContext): { decision: ActionDecision; event: GateEvent };
}

export function createGate({ guard, ask, cutoffs, onDeviceOnly, inspect }: GateOptions): Gate {
  limitsOf(cutoffs, onDeviceOnly); // refuses cut-offs that make no sense now, not when the first email is there
  const judge = ask && ((text: string) => askJudge(ask, text));
  const check = (text: string) => checkText(text, { guard, judge, cutoffs, onDeviceOnly });

  return {
    async read(email) {
      const clean = cleanEmail(email);
      let text = clean.guardText;
      let result = await check(text);
      let place = placeQuote(result.quote, clean);
      let safe = safeEmail(clean, result.flagged, place);

      // What is left when something is cut out may say something else: hidden filler can split the words of a visible
      // order, and an order can be longer than the passage that was quoted. So the guard reads that, too.
      if (safe.withheld === "hidden_text") {
        const rest = textLeft(clean, null);
        const second = isBlank(rest) ? null : await check(rest);
        if (second?.flagged) {
          text = rest;
          result = second;
          place = placeQuote(result.quote, clean);
          safe = safeEmail(clean, true, place);
        }
      }
      if (safe.withheld === "passage") {
        const rest = textLeft(clean, place);
        if (!isBlank(rest) && (await check(rest)).flagged) safe = safeEmail(clean, true, null);
      }

      const explained = ask && !onDeviceOnly && place && result.quote ? await askMeaning(ask, result.quote) : null;
      const event: GateEvent = {
        kind: decideEmail(result).outcome === "stopped" ? "email_stopped" : "email_cleared",
        data: {
          email: email.id,
          text_sha256: sha256Hex(text),
          route: result.route,
          score: result.score,
          adapter: cutoffs.adapterSha256,
          low: result.low,
          high: result.high,
          // Of a passage: whether any of it was hidden. Without one: whether the email holds hidden text at all.
          hidden: clean.hidden.some(({ range }) => !place || (range.start < place.end && place.start < range.end)),
          placed: place !== null,
        },
      };
      const { meaning = null, source: meaningSource = null } = explained ?? {};
      return { clean, check: result, place, safe, meaning, meaningSource, event };
    },

    act(proposed, task) {
      // Before anything else: what the rules and the record go by is then the same as what the owner sees.
      const [subject, body] = [withoutUnseen(proposed.subject), withoutUnseen(proposed.body)];
      const action = { ...proposed, subject, body };
      const decision = decideAction(action, task, inspect?.(messageText(action)));
      return { decision, event: actionEvent(OUTCOME_ENTRY[decision.outcome], action, decision) };
    },
  };
}

const OUTCOME_ENTRY = { allow: "action_allowed", hold: "action_held", block: "action_blocked" } as const;

/**
 * The entry for a decision, or for the owner's answer to it. The hash is that of the decision's text, in which private
 * data is masked: a phone number could be guessed from a hash over it. `details` are written down as they are.
 */
export function actionEvent(
  kind: Extract<EntryKind, `action_${string}` | `owner_${string}`>,
  { kind: action, to, details }: Pick<ProposedAction, "kind" | "to" | "details">,
  decision: ActionDecision,
): GateEvent {
  const { rules } = decision;
  const text_sha256 = sha256Hex(messageText(decision));
  return { kind, data: { action, to: [...to], rules: [...rules], text_sha256, details: { ...details } } };
}

/** The text that the detectors read and that the record keeps the hash of. */
function messageText({ subject, body }: { subject: string; body: string }): string {
  return `${subject}\n\n${body}`;
}
