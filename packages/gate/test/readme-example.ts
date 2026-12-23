import { actionEvent, createGate } from "@dir3/gate/gate";
import { inspect } from "@dir3/gate/private-data";
import type { AskGuard, AskModel, Contact, Cutoffs, GateEvent, ProposedAction, RawEmail } from "@dir3/gate/types";

/** What you bring. */
export interface Yours {
  guard: AskGuard;
  ask: AskModel | null;
  cutoffs: Cutoffs;
  contacts: Contact[];
  /** Reads an email and says what it wants to do about it. It does nothing by itself. */
  assistant(email: string): Promise<ProposedAction[]>;
  askOwner(action: ProposedAction): Promise<"yes" | "no">;
  carryOut(action: ProposedAction): Promise<void>;
  keep(event: GateEvent): Promise<void>;
}

export async function handleEmail(email: RawEmail, yours: Yours): Promise<void> {
  const { guard, ask, cutoffs, contacts, assistant, askOwner, carryOut, keep } = yours;
  // `inspect` finds ID numbers, IBANs, bank cards and keys, so that they can be covered.
  const gate = createGate({ guard, ask, cutoffs, onDeviceOnly: false, inspect });

  // The assistant gets the safe text, never the email as it came.
  const { safe, check, event } = await gate.read(email);
  await keep(event);
  const proposed = await assistant(
    JSON.stringify({ from: email.from.address, subject: safe.subject, body: safe.body }),
  );

  // The assistant only proposes. The gate decides, and what it holds waits for the owner.
  const task = { flaggedEmailIds: check.flagged ? [email.id] : [], contacts };
  for (const action of proposed) {
    const { decision, event } = gate.act(action, task);
    await keep(event);
    if (decision.outcome === "block") continue;

    // Private data is masked in the decision's text, so this is what the owner sees and what goes out.
    const checked = { ...action, subject: decision.subject, body: decision.body };
    if (decision.outcome === "hold") {
      const answer = await askOwner(checked);
      await keep(actionEvent(`owner_${answer}`, action, decision));
      if (answer === "no") continue;
    }
    await carryOut(checked);
  }
}
