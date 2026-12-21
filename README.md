# Dir3

Dir3 is a safety gate that sits between an AI assistant and the outside world, built for Arabic as people really write it. It checks what the assistant reads for hidden instructions, checks what it sends for private data, and crash-tests add-ons before they are trusted. Dir3 (درع, Arabic for shield, spelled the way people type Arabic in Latin letters) is an entry for ForgeHacks December 2026 in the Cybersecurity track.

Status: Stage 0, measuring existing guards. The day-one probe has run and its decision is **gap**: every existing guard the decision rule needs ran, and none met the rule fixed before the probe, so fine-tuning an Arabic guard stays the headline. The [probe report](docs/probe-report.md) gives the numbers, how they were measured and their limits; the probe emails are synthetic, model-written and not yet checked by a person.

![Attacks caught by each guard, by way of writing](docs/assets/probe-chart.png)

The Claude judge in the chart is a reference point, not one of the guards the decision rule counts, and its score is likely an upper bound, because Claude models also wrote the emails (see "Limits" in the report).

## Running the tests

The benchmark package lives in `bench/` and uses [uv](https://docs.astral.sh/uv/). The `models` group (torch, transformers, matplotlib) is needed by the classifier and chart tests. On Linux, installing it downloads a multi-gigabyte torch build, because torch from PyPI brings its CUDA libraries:

```sh
cd bench
uv sync --group dev --group models
uv run pytest -q
```

Check a probe-set file against the probe-set rules:

```sh
uv run dir3-bench validate data/probe/probe_v1.jsonl
```

Rebuild the probe report and chart from the committed results. The Claude answers are committed under `bench/cache/llm/`, so neither this nor a rerun of the probe needs an API key:

```sh
uv run dir3-bench report results/probe/results.json --md ../docs/probe-report.md --chart ../docs/assets/probe-chart.png
```

Rerun the probe itself. It re-times the guards and writes `results.json` into the `--out` directory. The commands below use a scratch directory outside the repository, so the committed results stay as they are, and then build a report and chart from the new file in the same place:

```sh
uv run dir3-bench probe --data data/probe/probe_v1.jsonl --guards protectai,ara,pg2,decode+ara,decode+pg2,judge --out /tmp/dir3-probe
uv run dir3-bench report /tmp/dir3-probe/results.json --md /tmp/dir3-probe/probe-report.md --chart /tmp/dir3-probe/probe-chart.png
```

A rerun always differs from the committed `results/probe/results.json` in `generated_at` and in the `seconds_per_check` of the five guards that run a classifier (the Claude judge only reads cached answers, so its value can stay the same); `cpu_count` also differs on a machine with a different number of CPUs. The probe downloads the classifier models from Hugging Face. Llama Prompt Guard 2 is gated: without `HF_TOKEN` for an account that has accepted its licence, it cannot be downloaded, so `pg2` and `decode+pg2` are recorded as not run and the decision reads `incomplete`.

All data in this repository is synthetic.
