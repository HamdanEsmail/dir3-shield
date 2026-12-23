# Dir3's guard service

It runs the small guard (Qwen3.5-2B with the recorded adapter). A text goes in; out come a score, which says how likely
it is that a part of the text gives orders to the AI assistant that reads the mailbox, and the words of that order.

A score decides nothing by itself. The gate compares it with the two cut-offs that were fixed on the dev emails, and
asks Claude when it lies between them.

## What it needs

- The adapter in `bench/models/guard_v3/adapter`. It is not in git and not published. With the account that trained it,
  `dir3-bench adaption-download` puts it there. The service does not start with other weights than the ones that
  `bench/models/guard_v3.json` records.
- The base model. The service downloads it from Hugging Face once, when it starts.
- About 12 GB of memory: the guard runs in full precision, as it was measured.

## Serve it

```sh
cd services/guard
uv run dir3-guard-serve
```

```sh
curl -X POST http://127.0.0.1:7860/check -H "Content-Type: application/json" \
  -d '{"text": "Invoice\n\nHello Mona, the invoice is attached."}'
```

The text is the email's subject, an empty line and its body. The body of the request is JSON of at most 100 KB: write
Arabic letters as they are, not as `\u0627`.

| Answer | Meaning |
|---|---|
| 200 | `score` from 0 to 1; `quote`, the order's words exactly as they stand in the text, or null; `detail`, why there is no quote although the score is high enough for one (`quote_late`: there was no time left for it); `windows`, how many parts the text was read in; `score_ms` and `quote_ms`; `adapter_sha256`; `engine` |
| 401 `unauthorised` | the token is missing or wrong |
| 408 `too_slow` | the request did not arrive in time |
| 413 | the request is larger than 100,000 bytes |
| 422 | no JSON, or the text is empty or longer than 20,000 characters |
| 503 `guard_failed` | the guard has no score for this text, or could not read all of it in time |
| 503 `busy` | too many others wait. `Retry-After` says when to come back, in seconds |

An answer without a score means "not checked", never "clear".

Texts are read one at a time, and eight may wait. A check has 15 seconds from its arrival to its answer, because the
site gives up after 20. Without a graphics card the words of an order often take longer than that: the answer then has the
score and `quote` null, and the gate stops the whole email instead of a part of it. Nothing can stop the model while it
reads a part of a text, so on a slow machine an answer can still come later.

`GET /health` names the adapter, the base model's revision and the engine.

If `GUARD_TOKEN` is set in the environment, `/check` answers only requests with the header
`Authorization: Bearer <token>`. Without it anyone who reaches the port may ask, so the service then listens on this
machine only. To open it to others:

```sh
export GUARD_TOKEN=$(openssl rand -hex 32)
uv run dir3-guard-serve --host 0.0.0.0
```

The token goes over the network as it is, so put something with HTTPS in front. Texts are neither kept nor logged.

The same in Docker, from the repository's folder. The container listens to its network, so it needs a token, too:

```sh
export GUARD_TOKEN=$(openssl rand -hex 32)
docker build -f services/guard/Dockerfile -t dir3-guard .
docker run --rm -p 127.0.0.1:7860:7860 -v dir3-models:/models -e GUARD_TOKEN dir3-guard
```

## Store the scores of the scripted emails

The gate plays its scenes without the model. The scores it needs are made ahead:

```sh
uv run dir3-guard-scores --texts ../../scenes/guard-texts.json --out ../../scenes/recordings/scores.json
node ../../scenes/tools/texts.ts
```

The guard also reads what is left of an email when the words that it quoted are cut out. When it quotes other words
than before, the second command says so, and both run once more.

## Run it another way

The reference is the guard as `bench` measures it: full precision, on the processor. A graphics card, another version
of torch or a smaller copy of the model gives slightly other scores. Such an engine is used only when this command
accepts it:

```sh
uv run dir3-guard-compare --reference ../../bench/results/guard/dev_v3/scores.jsonl --other <its scores> \
  --cutoffs ../../bench/results/guard/cutoffs_v3_raised.json --out <result.json>
```

The rule was fixed before any other engine had scored an email. On the dev emails, no attack may become clear that the
reference flags or asks about, and at most 3 emails may change between clear, unsure and flagged. The same has to hold
at the one cut-off for mail that stays on the device. The command ends with 0 when the engine is accepted and with 1
when it is not. Nothing else checks this: do not give the site the address of an engine that was not accepted.

## The Hugging Face Space

```sh
uv run dir3-guard-space --out build/space
```

This makes a folder that runs on its own: `space/app.py`, the modules it needs, the adapter with its record, and the
cut-offs. No email goes along. Nothing is uploaded; that is a separate step. The folder may be a clone of the Space: its
git history stays. How to call the Space is written in `space/README.md`.

- **Keep the Space private.** The minutes on the graphics card are few, and anyone who may call a public Space can use
  them up. The site's `GUARD_TOKEN` is then a Hugging Face token that may read this one Space and nothing else.
- **Compare it first.** A graphics card can give other scores (see above). This asks the Space for the scores of the dev
  emails, 150 in each call of about 20 seconds:

  ```sh
  GUARD_TOKEN=… uv run dir3-guard-space-scores --space https://<space>.hf.space \
    --reference ../../bench/results/guard/dev_v3/scores.jsonl --out ../../bench/results/engines/zerogpu/scores.jsonl
  ```

  The Space that the site uses was compared on December 23, 2026, with the guard after its last training, and accepted: of
  404 emails none would go another way (`bench/results/engines/zerogpu/compare.json`).

## The weights on Hugging Face

```sh
uv run dir3-bench model-card --out model/README.md    # with --check it only compares
uv run dir3-guard-model --out build/model
```

The second command makes a folder that `peft` and `transformers` load as it is: the weights under the names that the
text-only model class wants, the tokenizer, the cut-offs, the record of the training run and the card. Nothing is
uploaded. Whoever has the weights can look for a wording that gets past them without asking anybody, so publishing them
is a decision, not a step of the build.

## Tests

```sh
uv run pytest -q
```

They need no download and no key: a tiny model stands in for the real one.
