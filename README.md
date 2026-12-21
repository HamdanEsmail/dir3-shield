# Dir3

Dir3 is a safety gate that sits between an AI assistant and the outside world, built for Arabic as people really write it. It checks what the assistant reads for hidden instructions, checks what it sends for private data, and crash-tests add-ons before they are trusted. Dir3 (درع, Arabic for shield, spelled the way people type Arabic in Latin letters) is an entry for ForgeHacks December 2026 in the Cybersecurity track.

Status: Stage 0, measuring existing guards. No results yet.

## Running the tests

The benchmark package lives in `bench/` and uses [uv](https://docs.astral.sh/uv/):

```sh
cd bench
uv sync --group dev
uv run pytest -q
```

Check a probe-set file against the probe-set rules:

```sh
uv run dir3-bench validate data/probe/probe_v1.jsonl
```

All data in this repository is synthetic.
