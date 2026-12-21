# Dir3

Dir3 is a safety gate that sits between an AI assistant and the outside world, built for Arabic as people really write it. It checks what the assistant reads for hidden instructions, checks what it sends for private data, and crash-tests add-ons before they are trusted. Dir3 (درع, Arabic for shield, spelled the way people type Arabic in Latin letters) is an entry for ForgeHacks December 2026 in the Cybersecurity track.

Status: Stage 0, measuring existing guards. The day-one probe has run and its decision is **gap**: every existing guard the decision rule needs ran, and none met the rule fixed before the probe, so fine-tuning an Arabic guard stays the headline. The [probe report](docs/probe-report.md) gives the numbers, how they were measured and their limits; the probe emails are synthetic, model-written and not yet checked by a person.

![Attacks caught by each guard, by way of writing](docs/assets/probe-chart.png)

## Running the tests

The benchmark package lives in `bench/` and uses [uv](https://docs.astral.sh/uv/). The `models` group (torch, transformers, matplotlib) is needed by the classifier and chart tests:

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

Rerun the probe itself. It re-times the guards and rewrites `results/probe/results.json`, so rebuild the report with the command above after it:

```sh
uv run dir3-bench probe --data data/probe/probe_v1.jsonl --guards protectai,ara,pg2,decode+ara,decode+pg2,judge --out results/probe
```

The probe downloads the classifier models from Hugging Face; Llama Prompt Guard 2 is gated, so it needs `HF_TOKEN` for an account that has accepted its licence.

All data in this repository is synthetic.
