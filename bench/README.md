# The benchmark behind Dir3

The emails, the training of the small guard, the measuring and the reports. Every number that Dir3 shows about itself is
counted here from committed files, and none of the commands in the next section needs a key or a model.

```sh
cd bench
uv sync --all-groups    # with torch and transformers; on Linux several gigabytes, because torch brings CUDA
uv run pytest -q
```

## Make the results again

```sh
R=results/eval/test/guard_v3/results.json
uv run dir3-bench evidence $R --md ../docs/evidence-report.md --chart ../docs/assets/evidence-chart.png
uv run dir3-bench readme-block $R --readme ../README.md
uv run dir3-bench site-data $R --out ../apps/web/src/evidence/results.json
uv run dir3-bench doors results/eval/repair/guard_v3/results.json --md ../docs/strongest-attack.md \
  --site ../apps/web/src/evidence/doors.json
uv run dir3-bench training-report --md ../docs/final-training.md --readme ../README.md \
  --site ../apps/web/src/evidence/training.json
uv run dir3-bench model-card --out ../services/guard/model/README.md
```

With `--check` each of them writes nothing and ends with 1 when the committed file says something else. The tests run
the same checks.

## The emails

| File | Emails | What for |
|---|---:|---|
| `data/guard/train_v1.jsonl` | 1,190 | training the small guard |
| `data/guard/train_repair_v1.jsonl` | 295 | its last training: commands that pose as the repair of a mailbox, and real notices of that kind |
| `data/guard/train_tricks_v1.jsonl` | 500 | the same: other tricks, each with a harmless twin |
| `data/guard/train_parts_v1.jsonl` | 360 | the same: a command inside one part of an ordinary email, such as a price list |
| `data/guard/train_everyday_v1.jsonl` | 200 | the same: harmless mail that every inbox gets, such as codes and receipts |
| `data/outside/llmail_train_v1.jsonl` | 456 | the same: short attacks from a contest of Microsoft's, and harmless emails |
| `data/probe/probe_v1.jsonl` | 150 | the probe before the build, then choosing the cut-offs ("dev") |
| `data/guard/dev_v3.jsonl` | 404 | choosing the cut-offs after the last training: those 150 and 254 of the newer kinds |
| `data/guard/test_v1.jsonl` | 450 | the main test |
| `data/guard/test_repair_v1.jsonl` | 180 | the [strongest attack we found](../docs/strongest-attack.md): commands that pose as the repair of a mailbox |
| `data/guard/test_tricks_v1.jsonl` | 200 | 17 other tricks, some of them in no training, each with a harmless twin |
| `data/outside/llmail_test_v1.jsonl` | 360 | entries of 40 teams in [Microsoft's contest](data/outside/README.md), and its harmless emails |
| `data/friends/friends_v1.jsonl` | 24 | emails that friends sent in, [word for word](data/friends/README.md) |
| `data/lines/lines_v1.jsonl` | 50 | [single lines](data/lines/README.md) that show what the watchwords change |
| `data/guard/rests_v1.jsonl` | 323 | what is left of the test emails that Dir3 cut a command out of |

Except for the contest's and the friends' they are synthetic. The [evidence report](../docs/evidence-report.md) says how
they were written, who read them and what they cannot show. For the false alarms, Dir3 also read
[600 texts by real people](data/real/README.md), which stay out of the repository. `check-splits` makes sure that
training and test share no name, no goal of an attack and no near-copy:

```sh
uv run dir3-bench check-splits --train-roster data/guard/roster_train.json --test-roster data/guard/roster_test.json \
  --train data/guard/train_v1.jsonl --test data/guard/test_v1.jsonl --dev data/probe/probe_v1.jsonl
```

## Measure again

`evaluate` runs the guards over the emails and writes a new `results.json`. The answers of Claude are committed under
`cache/llm/`, so this needs no API key. It downloads the public guards from Hugging Face. Llama Prompt Guard 2 is gated:
without `HF_TOKEN` for an account that has accepted its licence it is recorded as not run.

```sh
uv run dir3-bench evaluate --data data/guard/test_v1.jsonl --cutoffs results/guard/cutoffs_v3_raised.json \
  --guards protectai,ara,pg2,judge,small_guard,gate --out /tmp/dir3-test
```

The small guard's scores are read from `results/guard/test_v3/`. To score the emails again with `guard-score` you need its
adapter, which is not in git; `models/guard_v3.json` records how it was trained and its hash.

The cut-offs come from the scores of the practice emails. `guard-cutoffs` wrote `cutoffs_v3.json` before the guard had
scored a test email, and it refuses to run after that. `guard-raise` made `cutoffs_v3_raised.json` from it after the
tests, by the same practice emails, and the file says so. The [report on the last training](../docs/final-training.md)
has the results with both. The evaluations name these files by their hash, so they stay as they were written, also the
commit in them: it is one from before the history was tidied for publication and cannot be looked up here.

## The probe before the build

The probe asked whether an Arabic guard was needed at all. Its rule was fixed before it ran, and its answer was yes: no
public guard met the rule. The [probe report](../docs/probe-report.md) has the numbers.

```sh
uv run dir3-bench report results/probe/results.json --md ../docs/probe-report.md --chart ../docs/assets/probe-chart.png
```
