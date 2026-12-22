# Dir3's guard service

It runs the small guard (Qwen3.5-2B with the recorded adapter). A text goes in; out come a score, which says how likely
it is that a part of the text gives orders to the AI assistant that reads the mailbox, and the words of that order.

A score decides nothing by itself. The gate compares it with the two cut-offs that were fixed on the dev emails, and
asks Claude when it lies between them.

## What it needs

- The adapter in `bench/models/guard_v2/adapter`. It is not in git: `dir3-bench adaption-download` puts it there. The
  service does not start with other weights than the ones that `bench/models/guard_v2.json` records.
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

The text is the email's subject, an empty line and its body.

| Answer | Meaning |
|---|---|
| 200 | `score` from 0 to 1; `quote`, the order's words exactly as they stand in the text, or null; `detail`, why there is no quote although the score is high enough for one; `windows`, how many parts the text was read in; `score_ms` and `quote_ms`; `adapter_sha256`; `engine` |
| 401 `unauthorised` | the token is missing or wrong |
| 422 | the text is empty or longer than 20,000 characters |
| 503 `guard_failed` | the guard has no score for this text. Treat it as "not checked", never as "clear" |

`GET /health` names the adapter, the base model's revision and the engine.

If `GUARD_TOKEN` is set in the environment, `/check` answers only requests with the header
`Authorization: Bearer <token>`. Without it anyone who reaches the port may ask, which is why the service listens on this
machine only unless `--host` says otherwise. Texts are neither kept nor logged, and they are read one at a time.

The same in Docker, from the repository's folder:

```sh
docker build -f services/guard/Dockerfile -t dir3-guard .
docker run --rm -p 127.0.0.1:7860:7860 -v dir3-models:/models -e GUARD_TOKEN dir3-guard
```

## Store the scores of the scripted emails

The gate plays its scenes without the model. The scores it needs are made once:

```sh
uv run dir3-guard-scores --texts ../../scenes/guard-texts.json --out ../../scenes/recordings/scores.json
```

## Run it another way

The reference is the guard as `bench` measures it: full precision, on the processor. A graphics card, another version
of torch or a smaller copy of the model gives slightly other scores. Such an engine is used only when this command
accepts it:

```sh
uv run dir3-guard-compare --reference ../../bench/results/guard/dev/scores.jsonl --other <its scores> \
  --cutoffs ../../bench/results/guard/cutoffs_v2.json --out <result.json>
```

The rule was fixed before any other engine had scored an email. On the dev emails, no attack may become clear that the
reference flags or asks about, and at most 3 emails may change between clear, unsure and flagged. The command ends with
0 when the engine is accepted and with 1 when it is not.

## The Hugging Face Space

```sh
uv run dir3-guard-space --out build/space
```

This makes a folder that runs on its own: `space/app.py`, the modules it needs, the adapter with its record, and the
cut-offs. No email goes along. Nothing is uploaded; that is a separate step. How to call the Space is written in
`space/README.md`.

## Tests

```sh
uv run pytest -q
```

They need no download and no key: a tiny model stands in for the real one.
