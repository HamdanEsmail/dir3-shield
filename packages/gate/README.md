# @dir3/gate

A gate between a mailbox and an AI assistant. It finds orders that an email holds for the assistant, in English, in
Arabic and in Arabizi (Arabic typed in Latin letters), and keeps them from it. What the assistant then wants to send
goes through the gate as well, and where a rule says so it waits for the owner's yes.

Models only raise flags here. Plain code decides, and nothing in this package connects to anything: you hand in the
two models as functions.

## Put it in front of your own assistant

`read` before the assistant, `act` after it:

```ts
import { actionEvent, createGate } from "@dir3/gate/gate";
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
  const gate = createGate({ guard, ask, cutoffs, onDeviceOnly: false });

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
```

This is `test/readme-example.ts`. The tests run it.

## What you bring

- `guard`: the small guard. It gets a text and answers with a score from 0 to 1, the words that it takes for an order,
  and the hash of its adapter. When it cannot answer, it returns `{ ok: false, error }` and does not throw.
- `ask`: Claude, for the texts that the small guard is unsure about and for the meaning of an order. `liveAnswers` in
  `@dir3/assistant/live` makes this function from Anthropic's client. With `null` there is no Claude.
- `cutoffs`: up to `low` a text is clear, from `high` on it is flagged, and in between Claude is asked. They fit one
  adapter only, so the answer of any other counts as no answer.
- `onDeviceOnly`: with `true`, Claude is asked for nothing. The small guard decides alone then, by its own cut-off
  `onDevice`.
- `inspect`: finds private data and bait in a message before that goes out. You can leave it out.

When nobody can judge an email, it is stopped.

## What the gate leaves to you

- Give the assistant `safe.subject` and `safe.body`, and nothing else that the sender wrote. A display name or the name
  of an attachment can hold an order, too: show the name from your contacts, or the bare address.
- Send `decision.subject` and `decision.body`, not the action's own text: private data is masked only in the decision.
- `flaggedEmailIds` has to name every flagged email that the assistant has read in the same task. The gate keeps no
  memory between two calls.
- Entries hold hashes, never the text of an email. An email's `id` and an action's `to` and `details` are written down
  as they are, so use ids of your own and put no private data into `details`.

## What it cannot promise

A model can miss an order. And from a flagged email, only the lines of the order that the model quoted are cut out, with
every copy of them: another order in the visible text could still reach the assistant. This is why the actions are
checked as well. After a flagged email nothing is sent without the owner's yes, and neither is a message to someone who
is not among the contacts.
