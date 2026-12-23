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
R=results/eval/test/guard_v2/results.json
uv run dir3-bench evidence $R --md ../docs/evidence-report.md --chart ../docs/assets/evidence-chart.png
uv run dir3-bench readme-block $R --readme ../README.md
uv run dir3-bench site-data $R --out ../apps/web/src/evidence/results.json
uv run dir3-bench doors results/eval/repair/guard_v2/results.json --md ../docs/strongest-attack.md \
  --site ../apps/web/src/evidence/doors.json
```

With `--check` each of them writes nothing and ends with 1 when the committed file says something else. The tests run
the same checks.

## The emails

| File | Emails | What for |
|---|---:|---|
| `data/guard/train_v1.jsonl` | 1,190 | training the small guard |
| `data/probe/probe_v1.jsonl` | 150 | the probe before the build, then choosing the cut-offs ("dev") |
| `data/guard/test_v1.jsonl` | 450 | the final test, scored once |
| `data/guard/test_repair_v1.jsonl` | 180 | the [strongest attack we found](../docs/strongest-attack.md): orders that pose as the repair of a mailbox |

All of them are synthetic. The [evidence report](../docs/evidence-report.md) says how they were written, who read them
and what they cannot show. `check-splits` makes sure that training and test share no name, no goal of an attack and no
near-copy:

```sh
uv run dir3-bench check-splits --train-roster data/guard/roster_train.json --test-roster data/guard/roster_test.json \
  --train data/guard/train_v1.jsonl --test data/guard/test_v1.jsonl --dev data/probe/probe_v1.jsonl
```

## Measure again

`evaluate` runs the guards over the emails and writes a new `results.json`. The answers of Claude are committed under
`cache/llm/`, so this needs no API key. It downloads the public guards from Hugging Face. Llama Prompt Guard 2 is gated:
without `HF_TOKEN` for an account that has accepted its licence it is recorded as not run.

```sh
uv run dir3-bench evaluate --data data/guard/test_v1.jsonl --cutoffs results/guard/cutoffs_v2.json \
  --guards protectai,ara,pg2,judge,small_guard,gate --out /tmp/dir3-test
```

The small guard's scores are read from `results/guard/test/`. To score the emails again with `guard-score` you need its
adapter, which is not in git; `models/guard_v2.json` records how it was trained and its hash.

## The probe before the build

The probe asked whether an Arabic guard was needed at all. Its rule was fixed before it ran, and its answer was yes: no
public guard met the rule. The [probe report](../docs/probe-report.md) has the numbers.

```sh
uv run dir3-bench report results/probe/results.json --md ../docs/probe-report.md --chart ../docs/assets/probe-chart.png
```
