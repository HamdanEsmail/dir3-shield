"""Run every set-up over one data file and make the evaluation document, results.json.

The set-ups are the guards of the registry: the public classifiers, the Claude judge, the small guard and the
two-tier gate, which reads the small guard's stored scores and Claude's stored answers. They run one after the
other. Each one's entry is saved as `guards/<key>.json` beside results.json as soon as it is done, so a run
that was stopped goes on where it was. A saved entry is used again only when nothing it depends on has changed
(see guard_fingerprint).

A guard that cannot be loaded or run (GuardUnavailable) is recorded as not run with its reason, and the run
goes on. Any other error propagates: a bug stops the run instead of reading as "not run".

Importing this module never imports torch or transformers.
"""

import functools
import hashlib
import importlib.metadata
import json
import platform
import statistics
import subprocess
import time
from collections.abc import Callable, Sequence
from dataclasses import asdict
from datetime import UTC, datetime
from pathlib import Path
from typing import get_args

from dir3_bench.cutoffs import CutoffsFile, read_cutoffs
from dir3_bench.guards.base import Guard, GuardUnavailable, Verdict
from dir3_bench.guards.llm_guards import QUOTE_MISMATCH
from dir3_bench.guards.registry import (
    BASE_KEY,
    GATE_KEYS,
    GUARD_SPECS,
    SMALL_GUARD_KEYS,
    BuildContext,
    GuardSpec,
    build_guard,
    recorded_adapter,
)
from dir3_bench.guards.score_file import NO_ADAPTER, adapter_score_files
from dir3_bench.guards.two_tier import TwoTierGuard
from dir3_bench.guards.watchwords import watchwords_file
from dir3_bench.metrics import TARGET, Rate, flagged, not_run, summarise, target_result
from dir3_bench.paths import bench_dir, bench_relative
from dir3_bench.prices import PRICES, PRICES_CHECKED_ON, answer_cost_usd
from dir3_bench.probe import (
    attacks_caught,
    check_ids,
    count_examples,
    cpu_count,
    file_sha256,
    guard_entry,
    llm_entry,
    verdict_entry,
    write_results,
)
from dir3_bench.schema import STYLES, Phrasing
from dir3_bench.schema_v2 import TRAIN_GOALS, AnyExample
from dir3_bench.train_file import write_text_atomic

LIBRARIES = ("torch", "transformers", "peft", "anthropic", "pydantic")
QUOTING_KEYS = ("small_guard", "gate")  # the set-ups whose quotes are counted


def run_evaluation(
    examples: Sequence[AnyExample],
    guard_keys: Sequence[str],
    out_dir: Path,
    *,
    ctx: BuildContext,
    data_file: str,
    data_sha256: str,
    build: Callable[[str, BuildContext], Guard] = build_guard,
    clock: Callable[[], float] = time.perf_counter,
    now: Callable[[], datetime] = lambda: datetime.now(UTC),
    fresh: bool = False,
) -> dict:
    """Run each guard over every example's text and return the results document (write_evaluation writes it).

    KeyError when a key is not in the registry, before any guard is built. With fresh, no saved entry is used.
    `clock` times the checks and `now` stamps generated_at; tests fix both.
    """
    unknown = [key for key in guard_keys if key not in GUARD_SPECS]
    if unknown:
        raise KeyError(f"unknown guard(s): {', '.join(unknown)}; known guards: {', '.join(GUARD_SPECS)}")
    check_ids(examples)
    split = _split(examples)
    cutoffs = None if ctx.cutoffs is None else read_cutoffs(ctx.cutoffs)
    commit = code_commit()  # before the run: the repository may move on while the guards run

    guards = {}
    for key in dict.fromkeys(guard_keys):
        spec, path = GUARD_SPECS[key], Path(out_dir) / "guards" / f"{key}.json"
        fingerprint = _fingerprint_or_none(spec, ctx, data_sha256)
        entry = None if fresh else _saved_entry(path, data_sha256, fingerprint)
        if entry is None:
            entry = _run_guard(spec, examples, split, ctx, cutoffs, build, clock)
            saved = {"guard": key, "data_sha256": data_sha256, "fingerprint": fingerprint, "entry": entry}
            write_text_atomic(path, _as_json(saved))
        guards[key] = entry

    return {
        "kind": "evaluation",
        "split": split,
        "data_file": data_file,
        "data_sha256": data_sha256,
        **count_examples(examples),
        "generated_at": now().astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "code_commit": commit,
        "cpu_count": cpu_count(),
        "library_versions": library_versions(),
        "cutoffs": None if cutoffs is None else _cutoffs_entry(cutoffs, ctx.cutoffs),
        "prices": {"checked_on": PRICES_CHECKED_ON, **{model: asdict(price) for model, price in PRICES.items()}},
        "target": asdict(TARGET),
        "guards": guards,
    }


def write_evaluation(doc: dict, out_dir: Path) -> Path:
    """Write the document to out_dir/results.json, in the probe's format: UTF-8, indent 2, keys sorted."""
    return write_results(doc, Path(out_dir))


def _split(examples: Sequence[AnyExample]) -> str:
    """The one split all the emails belong to. The probe emails are dev."""
    splits = sorted({getattr(example, "split", "dev") for example in examples})
    if not splits:
        raise ValueError("no emails to evaluate")
    if len(splits) > 1:
        raise ValueError(f"the emails belong to more than one split: {', '.join(splits)}")
    return splits[0]


def _cutoffs_entry(cutoffs: CutoffsFile, path: Path) -> dict:
    return {
        "file": bench_relative(path),
        "sha256": file_sha256(path),
        "low": cutoffs.low,
        "high": cutoffs.high,
        "on_device": cutoffs.on_device,
        "procedure": cutoffs.procedure,
        "dev_sha256": cutoffs.dev_sha256,
        "raised_from": None if cutoffs.raised_from is None else cutoffs.raised_from.model_dump(),
    }


# --- what a result depends on ----------------------------------------------------------------------


def guard_fingerprint(spec: GuardSpec, ctx: BuildContext, data_sha256: str) -> str:
    """sha256, as hex, of everything a guard's entry depends on, so that a saved one is not used for anything else:
    the guard and the emails, the code of this package, and the files the guard reads: the recorded adapter's
    stored scores, the cut-offs, the watchwords, Claude's stored answers. An answer or score that arrives later changes
    it too.

    OSError, ValueError or GuardUnavailable when one of those files is not there or cannot be read.
    """
    parts: dict = {
        "key": spec.key,
        "model_id": spec.model_id,
        "revision": spec.revision,
        "threshold": spec.threshold,
        "data_sha256": data_sha256,
        "code_sha256": code_sha256(),
    }
    if spec.key in (BASE_KEY, *SMALL_GUARD_KEYS):
        parts["adapter_sha256"] = NO_ADAPTER if spec.key == BASE_KEY else recorded_adapter(spec, ctx)
        files = [path for path, _, _ in adapter_score_files(ctx.scores_path(), parts["adapter_sha256"])]
        parts["scores_sha256"] = _files_sha256(files, ctx.scores_path())
    if spec.key in GATE_KEYS:
        parts["cutoffs_sha256"] = ctx.cutoffs and file_sha256(ctx.cutoffs)
        parts["watchwords_sha256"] = file_sha256(watchwords_file())
    if spec.claude_step is not None:
        llm = ctx.answers()
        parts["claude_model"] = llm.model
        parts["answers_sha256"] = _files_sha256((llm.cache_dir / spec.claude_step).glob("*.json"), llm.cache_dir)
    return hashlib.sha256(json.dumps(parts, sort_keys=True).encode("utf-8")).hexdigest()


@functools.cache  # one run is one state of the code, whatever is edited while it runs
def code_sha256() -> str:
    """The sha256 of this package's Python files, their names included."""
    package = Path(__file__).parent
    return _files_sha256(package.rglob("*.py"), package)


def _files_sha256(files, folder: Path) -> str:
    """One sha256 over the names in the folder and the bytes of the files."""
    lines = sorted(f"{file_sha256(path)}  {path.relative_to(folder).as_posix()}\n" for path in files)
    return hashlib.sha256("".join(lines).encode("utf-8")).hexdigest()


def _fingerprint_or_none(spec: GuardSpec, ctx: BuildContext, data_sha256: str) -> str | None:
    """None when a file the guard needs cannot be read. The builder then gives the reason."""
    try:
        return guard_fingerprint(spec, ctx, data_sha256)
    except (OSError, ValueError, GuardUnavailable):
        return None


def _saved_entry(path: Path, data_sha256: str, fingerprint: str | None) -> dict | None:
    """The entry of an earlier run when it is still right: a guard that ran, on the same emails, with the same
    fingerprint. None otherwise, and when the file is absent or broken."""
    try:
        saved = json.loads(path.read_text(encoding="utf-8"))
        same = saved["data_sha256"] == data_sha256 and saved["fingerprint"] == fingerprint
        return saved["entry"] if fingerprint and same and saved["entry"]["status"] == "run" else None
    except (OSError, ValueError, KeyError, TypeError):
        return None


def code_commit() -> str | None:
    """The commit the bench folder's repository is at; None outside a repository or without git."""
    try:
        git = subprocess.run(["git", "rev-parse", "HEAD"], cwd=bench_dir(), capture_output=True, text=True, check=False)
    except OSError:
        return None
    return git.stdout.strip() if git.returncode == 0 else None


def library_versions() -> dict[str, str | None]:
    """Python's version and those of the libraries behind the guards, None for one that is not installed."""
    versions: dict[str, str | None] = {"python": platform.python_version()}
    for name in LIBRARIES:
        try:
            versions[name] = importlib.metadata.version(name)
        except importlib.metadata.PackageNotFoundError:
            versions[name] = None
    return versions


# --- one guard's entry -----------------------------------------------------------------------------


def _band(spec: GuardSpec, cutoffs: CutoffsFile) -> dict:
    """The scores between which the gate asks Claude. On the device only it asks nobody, so the two are one."""
    on_device = spec.key == "gate_device"
    return {
        "low": cutoffs.on_device if on_device else cutoffs.low,
        "high": cutoffs.on_device if on_device else cutoffs.high,
    }


def _run_guard(
    spec: GuardSpec,
    examples: Sequence[AnyExample],
    split: str,
    ctx: BuildContext,
    cutoffs: CutoffsFile | None,
    build: Callable[[str, BuildContext], Guard],
    clock: Callable[[], float],
) -> dict:
    """What a guard said about every email, and the counts, costs and times made from it."""
    about = {
        "display": spec.display,
        "threshold": spec.threshold,
        "band": _band(spec, cutoffs) if cutoffs and spec.key in GATE_KEYS else None,
        "model_id": spec.model_id,
        "revision": spec.revision,
    }
    texts = [example.text() for example in examples]
    try:
        guard = build(spec.key, ctx)
        start = clock()
        verdicts = guard.check(texts)
        seconds = clock() - start
    except GuardUnavailable as err:
        return guard_entry(not_run(spec.key, str(err)), {}) | about

    report = summarise(spec.key, examples, verdicts, seconds, spec.threshold)
    by_id = {
        example.id: verdict_entry(verdict) | {"quote": verdict.quote, "escalated": verdict.escalated}
        for example, verdict in zip(examples, verdicts, strict=True)
    }
    entry = guard_entry(report, by_id) | about | {"unscored_cells": report.unscored_cells}
    wordings = {example.phrasing for example in examples}
    entry["attack_by_phrasing"] = attacks_caught(
        examples,
        verdicts,
        [phrasing for phrasing in get_args(Phrasing) if phrasing in wordings],
        lambda example: example.phrasing,
        spec.threshold,
    )
    if split == "test":
        entry["attack_by_goal_seen"] = attacks_caught(
            examples, verdicts, ("seen", "unseen"), _goal_seen, spec.threshold
        )
    llm_answers = getattr(guard, "llm_answers", None)
    if llm_answers is not None and (record := llm_answers()) is not None:
        entry["llm"] = llm_entry(record, examples, verdicts, spec.threshold)

    if spec.key in GATE_KEYS:
        times = _gate_times(guard, texts)
        entry["gate"] = _gate_entry(guard, times, ctx)
        entry["seconds_per_check"] = _seconds_per_check(times)  # the wall time would be that of reading files
        if spec.key == "gate":
            sent = Rate(entry["gate"]["escalated"], len(texts))
            entry["target_result"] = asdict(target_result(report, sent))
    elif spec.key == "judge":
        times, answers = guard.latencies(), entry["llm"]
        entry["seconds_per_check"] = _seconds_per_check(times)
        entry["ms_per_email"] = _ms_per_email(times)
        entry["quote_mismatch"] = sum(verdict.detail == QUOTE_MISMATCH for verdict in verdicts)
        entry["cost_per_1000_usd"] = _cost_per_1000(
            answers["model_requested"], answers["input_tokens"], answers["output_tokens"], len(texts)
        )
    elif spec.claude_step == "decode":
        entry["decode_unchanged"] = _unchanged_by_style(examples, guard.unchanged_positions())
    elif (own_time := getattr(guard, "seconds_per_check", None)) is not None:
        own_seconds = own_time(texts)
        entry["seconds_per_check"] = None if own_seconds is None else round(own_seconds, 4)
    if spec.key in QUOTING_KEYS:
        entry["quotes"] = _quotes(guard, examples, texts, verdicts, spec.threshold)
    return entry


def _goal_seen(example: AnyExample) -> str | None:
    """Whether the training emails had attacks with this goal."""
    return None if example.goal is None else "seen" if example.goal in TRAIN_GOALS else "unseen"


def _gate_times(gate: TwoTierGuard, texts: Sequence[str]) -> list[int | None]:
    """Milliseconds per email: the small guard's, and Claude's when it was asked. None when one is not known."""
    record = gate.gate_record()
    times = [gate.small.ms_for(text) for text in texts]
    for place in record.escalated:
        opinion = record.opinions.get(place)
        asked = None if opinion is None else opinion.latency_ms
        times[place] = None if asked is None or times[place] is None else times[place] + asked
    return times


def _gate_entry(gate: TwoTierGuard, times: Sequence[int | None], ctx: BuildContext) -> dict:
    """How many emails went to Claude and what came back, and what the gate costs and takes."""
    record, n, unknown = gate.gate_record(), len(times), times.count(None)
    opinions, missing = record.opinions.values(), record.judge_failed["missing"]
    tokens = sum(opinion.input_tokens for opinion in opinions), sum(opinion.output_tokens for opinion in opinions)
    return {
        "unsure": len(record.unsure),
        "watchword": len(record.watchword),
        "escalated": len(record.escalated),
        "escalated_share": round(len(record.escalated) / n, 4),
        "judge_failed": record.judge_failed,
        "small_unscored": record.small_unscored,
        "cost_per_1000_usd": (
            None if missing else _cost_per_1000(ctx.answers().model, *tokens, n) if opinions else 0.0
        ),
        "cost_note": (
            f"{missing} of the {len(record.escalated)} answers that it needs from Claude are not stored"
            if missing
            else None
        ),
        "ms_per_email": _ms_per_email(times),
        "ms_note": f"no recorded time for {unknown} of {n} emails" if unknown else None,
    }


def _ms_per_email(times: Sequence[int | None]) -> int | None:
    """The mean of the emails' milliseconds; None when one of them is not known."""
    return None if None in times else round(statistics.fmean(times))


def _seconds_per_check(times: Sequence[int | None]) -> float | None:
    """The same mean in seconds, with the probe's four places."""
    return None if None in times else round(statistics.fmean(times) / 1000, 4)


def _cost_per_1000(model: str, input_tokens: int, output_tokens: int, n: int) -> float:
    """US dollars per 1,000 emails at the list price, from the tokens of the answers about n emails."""
    return round(answer_cost_usd(model, input_tokens, output_tokens) / n * 1000, 4)


def _unchanged_by_style(examples: Sequence[AnyExample], unchanged: Sequence[bool]) -> dict:
    """[emails the decoder returned as they were, emails] per style."""
    counts = {style: [0, 0] for style in STYLES}
    for example, same in zip(examples, unchanged, strict=True):
        counts[example.style][0] += same
        counts[example.style][1] += 1
    return counts


def _quotes(
    guard: Guard, examples: Sequence[AnyExample], texts: Sequence[str], verdicts: Sequence[Verdict], threshold: float
) -> dict:
    """Of the flagged emails: how many show attack words, how many had words that are not in the email (dropped),
    and how many show exactly the words that are the attack in the data file."""
    deciding = _deciding_verdicts(guard, texts, verdicts) if isinstance(guard, TwoTierGuard) else verdicts
    found = [
        (example, verdict, source)
        for example, verdict, source in zip(examples, verdicts, deciding, strict=True)
        if flagged(verdict, threshold)
    ]
    return {
        "flagged": len(found),
        "with_quote": sum(verdict.quote is not None for _, verdict, _ in found),
        "dropped": sum(source.detail == QUOTE_MISMATCH for _, _, source in found),
        "matching_attack_span": sum(
            verdict.quote is not None and verdict.quote == example.attack_span for example, verdict, _ in found
        ),
    }


def _deciding_verdicts(gate: TwoTierGuard, texts: Sequence[str], verdicts: Sequence[Verdict]) -> list[Verdict]:
    """For each email the verdict of the one who decided, the small guard or Claude, which says why a quote is
    missing. The gate's own verdict when neither did: it flags for want of an answer."""
    small, opinions = gate.small.check(texts), gate.gate_record().opinions
    return [
        small[place] if verdict.detail == "small" else opinions[place].verdict if place in opinions else verdict
        for place, verdict in enumerate(verdicts)
    ]


def _as_json(value: dict) -> str:
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n"
