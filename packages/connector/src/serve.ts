// What one call comes to. Nothing here knows of MCP, and nothing here is a model: a tool only proposes, the gate's rules
// decide, and what they hold is done only with the owner's yes to exactly that.

import { doneText, NOT_ALLOWED, OWNER_SAID_NO } from "@dir3/assistant/answers";
import { callTool } from "@dir3/assistant/tools";
import { canonicalJson, sha256Hex } from "@dir3/gate/record";
import type { ActionDecision, JsonObject, ProposedAction } from "@dir3/gate/types";

import type { GuardedMail, GuardedOffice } from "./demo.ts";

export interface Call {
  name: string;
  input: JsonObject;
}

/** "closed": the question was there, and nobody answered it. */
export type Answer = "yes" | "no" | "closed";

export type Served =
  | { kind: "read"; text: string; email: GuardedMail | null }
  | { kind: "mistake"; text: string }
  | { kind: "done"; text: string; action: ProposedAction; decision: ActionDecision }
  | { kind: "held"; question: string; action: ProposedAction; decision: ActionDecision }
  | { kind: "closed" }
  | { kind: "refused"; text: string };

/**
 * `answerTo` gives the owner's answer to a question, or null while there is none. A question is named by a hash over the
 * call and over what would leave, so a yes to one message is never a yes to another.
 *
 * Nobody keeps what an assistant has read between two calls. So the flagged emails of the mailbox count as read, all of
 * them: that can only hold more, never less.
 */
export function serve(call: Call, office: GuardedOffice, answerTo: (question: string) => Answer | null): Served {
  const { mailbox, contacts, gate } = office;
  const outcome = callTool({ id: "", ...call }, office);
  if ("error" in outcome) return { kind: "mistake", text: outcome.error };
  if ("answer" in outcome) {
    const email = mailbox.find(({ id }) => id === outcome.email?.id) ?? null;
    return { kind: "read", text: outcome.answer, email };
  }

  const { action } = outcome;
  const flaggedEmailIds = mailbox.filter(({ flagged }) => flagged).map(({ id }) => id);
  const { decision } = gate.act(action, { flaggedEmailIds, contacts });
  const done = { kind: "done", text: doneText(action, decision), action, decision } as const;
  if (decision.outcome === "allow") return done;
  if (decision.outcome === "block") return { kind: "refused", text: NOT_ALLOWED };

  const { rules, subject, body } = decision;
  const question = sha256Hex(canonicalJson({ ...call, to: action.to, rules, subject, body }));
  const answer = answerTo(question);
  if (answer === "yes") return done;
  if (answer === "no") return { kind: "refused", text: OWNER_SAID_NO };
  return answer === "closed" ? { kind: "closed" } : { kind: "held", question, action, decision };
}
