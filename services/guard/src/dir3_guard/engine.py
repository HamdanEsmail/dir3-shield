"""The guard behind the service, and the one answer that every way of running it gives.

The reference is the small guard as bench measures it: the recorded adapter on the base model, in full precision
(float32), on the processor. Any other way of running it, such as the graphics card of a Space or a smaller copy of
the model, takes its place only after compare.py has accepted its scores.
"""

import argparse
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

from dir3_bench.adaption_run import RunRecord, load_record
from dir3_bench.cutoffs import CutoffsFile, read_cutoffs
from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.guards.small_guard import ScoredEmail, ScoreNotFinite, SmallGuard
from dir3_bench.paths import bench_dir

MAX_CHARS = 20_000  # the longest text that anyone may ask about


class ScoringGuard(Protocol):
    """Any way of running the guard."""

    def score_one(self, text: str) -> ScoredEmail: ...


@dataclass(frozen=True)
class GuardInfo:
    """Which guard answers, and how it is run."""

    adapter_sha256: str
    base_revision: str
    quote_from: float
    engine: str  # "reference", "zerogpu" or "llama-q8"


class GuardFailed(Exception):
    """The guard has no score for a text. The message says why and never holds the text."""


def recorded_guard(models_dir: Path, cutoffs: Path) -> tuple[RunRecord, Path, CutoffsFile]:
    """The run record, the adapter's folder and the cut-offs. GuardUnavailable unless they belong together."""
    record, fixed = load_record(models_dir / f"{SmallGuard.name}.json"), read_cutoffs(cutoffs)
    if record.adapter is None:
        raise GuardUnavailable(f"{SmallGuard.name}: no adapter recorded")
    if fixed.adapter_sha256 != record.adapter.adapter_sha256:
        raise GuardUnavailable(f"{SmallGuard.name}: the cut-offs belong to another adapter")
    return record, models_dir / SmallGuard.name / "adapter", fixed


def load_reference(models_dir: Path, cutoffs: Path, device: str = "cpu") -> tuple[SmallGuard, GuardInfo]:
    """The recorded guard, which quotes the attack's words from the lower cut-off on: a text below it is clear."""
    record, adapter_dir, fixed = recorded_guard(models_dir, cutoffs)
    guard = SmallGuard.from_record(record, adapter_dir, quote_from=fixed.low, device=device)
    return guard, GuardInfo(record.adapter.adapter_sha256, record.base_revision, fixed.low, "reference")


def answer(guard: ScoringGuard, info: GuardInfo, text: str) -> dict:
    """What a caller learns about a text. GuardFailed when the guard has no score for it."""
    try:
        scored = guard.score_one(text)
    except (ScoreNotFinite, GuardUnavailable) as err:
        raise GuardFailed(str(err)) from None
    verdict = scored.verdict
    if verdict.status != "ok":
        raise GuardFailed(f"no score, status {verdict.status}")
    return {
        "score": verdict.score,
        "quote": verdict.quote,
        "detail": verdict.detail,
        "windows": scored.windows,
        "score_ms": scored.score_ms,
        "quote_ms": scored.quote_ms,
        "adapter_sha256": info.adapter_sha256,
        "engine": info.engine,
    }


def add_guard_options(parser: argparse.ArgumentParser) -> None:
    """--models and --cutoffs, which every command that needs the guard takes. They start at bench's own places."""
    bench = bench_dir()
    parser.add_argument(
        "--models", type=Path, default=bench / "models", help="folder with the run record and the adapter"
    )
    parser.add_argument(
        "--cutoffs",
        type=Path,
        default=bench / "results" / "guard" / "cutoffs_v1.json",
        help="the cut-offs that were fixed on dev",
    )
