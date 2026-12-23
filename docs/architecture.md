# How Dir3 is built

Dir3 stands between a mailbox and an AI assistant. This page follows an email in and a message out, and says what happens when a part fails. For what Dir3 does and how well, see the [README](../README.md) and the [evidence report](evidence-report.md).

Three rules hold everywhere:

1. **A model gives an opinion, plain code acts on it.** No model can send, pay or install anything, and none can lift a rule.
2. **What is unsure ends on the safe side.** An email that nobody can judge is stopped. A message that a rule does not like waits for the owner.
3. **The core connects to nothing.** [`packages/gate`](../packages/gate) is a library without network calls, clock or storage. The two models are handed in as functions, so the site, the tests, the recordings and a visitor's own Claude all run the same code.

## The way of an email

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#FCFDFD", "primaryBorderColor": "#17274B", "primaryTextColor": "#17274B", "lineColor": "#6B7794", "edgeLabelBackground": "#FCFDFD"}}}%%
flowchart TD
  email(["Email"]) --> clean["Clean-up<br/>find what a person cannot see"]
  clean --> guard{"Small guard<br/>how sure is it?"}
  guard -- "surely harmless,<br/>and no watched word" --> through["The email goes through"]
  guard -- "unsure, no answer,<br/>or a watched word" --> claude{"Claude<br/>reads it"}
  guard -- "surely a command" --> place["Find the quoted words<br/>in the email"]
  claude -- "harmless" --> through
  claude -- "a command" --> place
  place -- "found" --> cut["Cut the lines out"]
  place -- "not found" --> none["The assistant gets nothing of it"]
  cut --> again{"Read what is left<br/>once more"}
  again -- "harmless" --> rest["The rest goes through,<br/>with a note that something was cut"]
  again -- "still a command" --> none
```

| Step | What it does | Where |
|---|---|---|
| Clean-up | Reads the HTML as a browser would and finds text that no person sees: not displayed, too small, in the colour of the paper, transparent, off the page, clipped, or written in invisible characters. Nothing is thrown away here. The guard reads the hidden text as well, and every sign keeps its place in the original. | [`clean.ts`](../packages/gate/src/clean.ts), [`style.ts`](../packages/gate/src/style.ts) |
| Two-step check | The small guard gives a score between 0 and 1. Up to the lower cut-off the email is cleared, from the upper one it is stopped, and between them Claude decides. Claude also reads an email that the guard would clear when it has a word from the watch list: for an assistant, for instructions or for ignoring them. | [`two-tier.ts`](../packages/gate/src/two-tier.ts), [`watchwords.json`](../packages/gate/src/watchwords.json) |
| Place | Guard and Claude also give the exact words of the command. Plain code looks for them in the email, letter by letter. A model that invents a quote cannot cut anything. | [`quote.ts`](../packages/gate/src/quote.ts), [`place.ts`](../packages/gate/src/place.ts) |
| Cut | The lines that hold the passage go, in every copy that the email has of it. Hidden text never reaches the assistant, whatever it says. | [`passages.ts`](../packages/gate/src/passages.ts) |
| Second look | The rest is read again, because a command can be longer than its quote. If the rest is flagged, the assistant gets nothing. | [`gate.ts`](../packages/gate/src/gate.ts) |
| Meaning | Claude says in English and Arabic what the command wants, for the owner alone. No rule reads that sentence. | [`model.ts`](../packages/gate/src/model.ts) |

## The way of an action

The assistant can only propose. Every proposal goes through one list of rules in [`rules.ts`](../packages/gate/src/rules.ts), in this sequence, and all that apply are written down:

| When | Then |
|---|---|
| The message holds an ID number, an IBAN, a bank card or a key, and someone outside the contacts gets it | the number is covered, and the owner is asked |
| The assistant has read a stopped email in this task, and now wants to send or install something | the owner is asked |
| A recipient is not among the contacts | the owner is asked |
| It has an attachment | the owner is asked |
| It installs something | the owner is asked |
| It pays something | the owner is asked |

The list also has a rule against baits, made-up secrets that nobody should ever send. The part of Dir3 that would lay them out was not built, so that rule has nothing to find yet.

So a command that gets past the check still meets the rules. A kind of action that the list does not know is an error, and nothing goes out. The owner sees exactly the text that would leave, after everything that no screen shows has been taken out of it.

## The small guard

- **Model.** Qwen3.5-2B with a LoRA adapter, trained in Adaption's AutoScientist on 3,001 emails. How the emails were written, and what the training changed, is in the [report on the last training](final-training.md).
- **Answer.** One of two words, and after "ATTACK" the words of the command. The score comes from the model's weight on the two words, so it is a number and not a claim of the model about itself.
- **Cut-offs.** They were chosen on 404 emails that had no part in training or in a test, and their file names the adapter that they belong to. An answer from another adapter counts as no answer. The upper one was raised after the tests, and the watch list was added then, too ([why](final-training.md#two-changes-after-the-tests)).
- **Service.** [`services/guard`](../services/guard) reads one text at a time and lets 8 wait. It gives up after 15 seconds, compares its token in constant time, and puts no text into a log or an error. On the site it runs in a private Hugging Face Space with a shared graphics card. Without a card it needs about 20 seconds for an email.

## When something fails

| What fails | What happens |
|---|---|
| The small guard does not answer within 20 seconds, or another version of it answers | Claude alone reads the email |
| The guard may not decide alone, and Claude does not answer within 30 seconds, declines or gives an answer that makes no sense | The email counts as an attack |
| Claude is switched off by the visitor | The small guard decides alone, at a cut-off made for that and without the watch list. It stops more harmless emails then, and it is weak on single lines in Arabic and Arabizi |
| The day's money for Claude is used up | The scenes play from recordings and say so. Emails of visitors that the guard may not decide alone are stopped |
| The quoted words are not in the email | The assistant gets nothing of it |
| A live run breaks off | It goes on from the recording, and the page says so. One that hangs ends after 4 minutes |
| Two visitors change the same counter at the same moment | The change is made again, up to 4 times |
| Someone changes an old entry of the record | Every seal after it stops matching |

## Where each part runs

```mermaid
%%{init: {"theme": "base", "themeVariables": {"primaryColor": "#FCFDFD", "primaryBorderColor": "#17274B", "primaryTextColor": "#17274B", "lineColor": "#6B7794", "clusterBkg": "#D8E1E2", "clusterBorder": "#C3CED4", "titleColor": "#17274B", "edgeLabelBackground": "#FCFDFD"}}}%%
flowchart LR
  visitor(["Visitor's browser"])
  own(["Visitor's own Claude"])
  subgraph vercel [Vercel]
    site["The site<br/>Next.js"]
    address["The visitor's link<br/>MCP server"]
  end
  subgraph convex [Convex]
    gate["Dir3<br/>clean-up, cut-offs, rules"]
    record[("Record and sessions<br/>deleted after two days")]
    budget["Limits and<br/>the day's budget"]
  end
  subgraph space [Hugging Face Space]
    guard["The small guard<br/>Qwen3.5-2B with LoRA"]
  end
  subgraph anthropic [Anthropic API]
    judge["Claude Sonnet 5.5<br/>reads the doubtful emails"]
    assistant["Claude Haiku 5.5<br/>the assistant in the scenes"]
  end
  visitor -- pages --> site
  visitor <-- live --> gate
  own -- MCP --> address --> gate
  gate --> record
  gate --> guard
  gate --> budget
  budget --> judge
  budget --> assistant
```

## Money and abuse

- Every call to Claude sets aside the most that it can cost before it is made, and books the real price after it. When the day's 50 cents are used up, no call is made. The day is counted in one row, so two calls at the same moment cannot both take the last cent.
- A visitor can check 5 emails a minute and 20 an hour, and all visitors together 120 an hour and 300 a day. A script that invents new visitors meets the limits for everyone.
- "Fool Dir3" takes 5,000 characters of text or 20,000 of HTML.

All limits stand in [`budget.ts`](../apps/web/convex/budget.ts).

## What is kept

| What | For how long |
|---|---|
| A visitor's room: which emails were read, what the assistant did, the record | deleted after two days |
| A text from "Fool Dir3" | not at all, and no log has it. The record gets its hash |
| Counts: emails checked, stopped, misses and false alarms that visitors reported | as numbers without texts |
| The record | hashes of texts, scores, rules and answers. Each entry has a seal over itself and the seal before it |

## A visitor's own Claude

[`/claude`](https://dir3-eta.vercel.app/en/claude) gives a link that speaks MCP. The same library stands behind it, with the same rules. The difference is who asks: when a rule wants the owner, Dir3 puts its own question to the app, and to the page at the same time. What comes back counts for exactly one message, with its recipients, its text and its attachments. A message that differs in one letter is a new question. The code is in [`packages/connector`](../packages/connector).

## Your own inbox

[`packages/inbox`](../packages/inbox/README.md) runs on your own computer, between a real mailbox and an app that speaks MCP. It is the same library again, with a mailbox in place of the invented shop's. It opens the inbox for reading only and can save a draft, but it cannot send: a rule that waits for the owner would need a page or a question of its own, and a draft that you send yourself needs neither.

## How it is tested

- The library, the site and the back end have unit tests, and the pages that talk to them run in a real browser in both languages, with a check for accessibility.
- Every number in the reports, the README and on the evidence page comes from a result file by one command. A test makes them again and fails when one letter differs.
- The answers of Claude in the scenes are recordings of real calls. A test compares each request with the one that was recorded, so the scenes cannot drift away from the code.
