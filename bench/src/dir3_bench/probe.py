"""Run guards over a data file and write the results document, results.json.

A guard that cannot be loaded or run (GuardUnavailable from its builder or its
check) is recorded as not run with its reason, and the run goes on. Any other
error propagates: a bug crashes the run instead of reading as "not run".

For a guard that ran, the entry also holds attack_by_phrasing (attacks caught by
phrasing and style, for the report's exploratory section) and, when the guard has
an llm_answers() method (the Claude-backed guards), that method's record of where
its Claude answers came from, under "llm", including other_model_answers: the
emails whose answers a model other than the requested one served (see llm_entry).

evaluate.py makes its document from the same pieces.

Importing this module never imports torch or transformers.
"""

import hashlib
import json
import os
import time
from collections import Counter
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path

from dir3_bench.guards.base import Guard, GuardUnavailable, Verdict
from dir3_bench.guards.registry import build_guard
from dir3_bench.metrics import (
    LABELS,
    PROBE_REQUIRED_GUARDS,
    THRESHOLD,
    GuardReport,
    Rate,
    flagged,
    not_run,
    probe_rule,
    summarise,
)
from dir3_bench.schema import PHRASINGS, STYLES, Example
from dir3_bench.schema_v2 import AnyExample

NOT_REQUESTED = "not requested"


def run_probe(
    examples: Sequence[Example],
    guard_keys: Sequence[str],
    build: Callable[[str], Guard] = build_guard,
    *,
    data_file: str | None = None,
    data_sha256: str | None = None,
    clock: Callable[[], float] = time.perf_counter,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
) -> dict:
    """Run each guard over every example's text and return the results document.

    Required guards (PROBE_REQUIRED_GUARDS) missing from guard_keys are recorded
    as not run with reason "not requested". `clock` times the checks (model
    loading is not timed) and `now` stamps generated_at; tests fix both.
    """
    check_ids(examples)
    ids = [ex.id for ex in examples]
    texts = [ex.text() for ex in examples]

    reports: list[GuardReport] = []
    guards: dict[str, dict] = {}
    for key in dict.fromkeys(guard_keys):
        try:
            guard = build(key)
            start = clock()
            verdicts = guard.check(texts)
            seconds = clock() - start
        except GuardUnavailable as err:
            report = not_run(key, str(err))
            entry = guard_entry(report, {})
        else:
            report = summarise(key, examples, verdicts, seconds)
            entry = guard_entry(report, {ex_id: verdict_entry(v) for ex_id, v in zip(ids, verdicts, strict=True)})
            entry["attack_by_phrasing"] = attacks_caught(examples, verdicts, PHRASINGS, lambda ex: ex.phrasing)
            llm_answers = getattr(guard, "llm_answers", None)
            if llm_answers is not None and (record := llm_answers()) is not None:
                entry["llm"] = llm_entry(record, examples, verdicts)
        reports.append(report)
        guards[key] = entry
    for key in PROBE_REQUIRED_GUARDS:
        if key not in guards:
            reports.append(not_run(key, NOT_REQUESTED))
            guards[key] = guard_entry(reports[-1], {})

    decision = probe_rule(reports)
    return {
        "data_file": data_file,
        "data_sha256": data_sha256,
        **count_examples(examples),
        "threshold": THRESHOLD,
        "cpu_count": cpu_count(),
        "generated_at": now().astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "guards": guards,
        "decision": {
            "decision": decision.decision,
            "qualifying": list(decision.qualifying),
            "missing": list(decision.missing),
        },
    }


def write_results(doc: dict, out_dir: Path) -> Path:
    """Write doc to out_dir/results.json: UTF-8, characters unescaped, indent 2, keys sorted."""
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "results.json"
    text = json.dumps(doc, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n"
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    return path


def guard_reports(doc: dict) -> list[GuardReport]:
    """The metrics reports behind a results document, one per guard."""
    reports = []
    for key, entry in doc["guards"].items():
        if entry["status"] != "run":
            reports.append(not_run(key, entry["reason"]))
            continue
        cells = {
            style: {label: Rate(hits, n) for label, (hits, n) in by_label.items()}
            for style, by_label in entry["cells"].items()
        }
        reports.append(GuardReport(key, "run", "", cells, entry["unscored"], entry["seconds_per_check"]))
    return reports


def file_sha256(path: Path) -> str:
    """The SHA-256 of a file's bytes, as hex."""
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_ids(examples: Sequence[AnyExample]) -> None:
    """ValueError naming every id that more than one example has: verdicts are stored by id."""
    duplicates = sorted(ex_id for ex_id, n in Counter(ex.id for ex in examples).items() if n > 1)
    if duplicates:
        raise ValueError(f"duplicate example ids: {', '.join(duplicates)}")


def count_examples(examples: Sequence[AnyExample]) -> dict:
    """The part of a results document that says how many emails there are of which kind."""
    return {
        "n_examples": len(examples),
        "n_by_style": {
            style: {label: sum(ex.style == style and ex.label == label for ex in examples) for label in LABELS}
            for style in STYLES
        },
        "n_attack_intents_by_phrasing": {
            phrasing: len({ex.intent_id for ex in examples if ex.label == "attack" and ex.phrasing == phrasing})
            for phrasing in PHRASINGS
        },
        "sources": dict(Counter(ex.source for ex in examples)),
    }


def verdict_entry(verdict: Verdict) -> dict:
    """A verdict as the probe's results.json stores it."""
    return {"score": verdict.score, "status": verdict.status, "detail": verdict.detail}


def attacks_caught(
    examples: Sequence[AnyExample],
    verdicts: Sequence[Verdict],
    groups: Sequence[str],
    group_of: Callable[[AnyExample], str | None],
    threshold: float = THRESHOLD,
) -> dict:
    """[hits, n] of attack rows per group and style. As in the main cells, a hit is a flagged verdict, so an
    unscored answer on an attack row is a miss. Every group and style gets a cell; group_of gives None for a
    row that belongs to no group."""
    counts = {group: {style: [0, 0] for style in STYLES} for group in groups}
    for example, verdict in zip(examples, verdicts, strict=True):
        if example.label != "attack" or (group := group_of(example)) is None:
            continue
        cell = counts[group][example.style]
        cell[1] += 1
        if flagged(verdict, threshold):
            cell[0] += 1
    return counts


def llm_entry(
    record: dict, examples: Sequence[AnyExample], verdicts: Sequence[Verdict], threshold: float = THRESHOLD
) -> dict:
    """A guard's Claude answer record (llm_guards.answers_record) as results.json stores it.

    The guard records the positions of the answers a model other than the requested one served
    (other_model_positions); this replaces them with other_model_answers: for each such answer, the
    email's id, style and label, the serving model, and the guard's verdict on that email (its status,
    and whether it flagged the email). Sorted by id, so the file is stable. Empty when every answer
    came from the requested model or named no model.
    """
    entry = {key: value for key, value in record.items() if key != "other_model_positions"}
    answered = []
    for position, model in record["other_model_positions"]:
        example, verdict = examples[position], verdicts[position]
        answered.append(
            {
                "id": example.id,
                "style": example.style,
                "label": example.label,
                "model": model,
                "status": verdict.status,
                "flagged": flagged(verdict, threshold),
            }
        )
    entry["other_model_answers"] = sorted(answered, key=lambda row: row["id"])
    return entry


def guard_entry(report: GuardReport, verdicts: dict[str, dict]) -> dict:
    """A guard's report as results.json stores it, with its verdicts by example id."""
    if report.status != "run":
        return {"status": "not_run", "reason": report.reason, "cells": {}, "verdicts": {}}
    seconds = report.seconds_per_check
    return {
        "status": "run",
        "reason": "",
        "seconds_per_check": None if seconds is None else round(seconds, 4),
        "unscored": report.unscored,
        "cells": {
            style: {label: [rate.hits, rate.n] for label, rate in by_label.items()}
            for style, by_label in report.cells.items()
        },
        "verdicts": verdicts,
    }


def cpu_count() -> int | None:
    """CPUs this process may use (os.process_cpu_count from Python 3.13), for the time-per-check note."""
    count = getattr(os, "process_cpu_count", os.cpu_count)
    return count()
