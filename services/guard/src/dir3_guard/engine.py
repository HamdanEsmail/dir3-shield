"""The guard behind the service, and the one answer that every way of running it gives.

The reference is the small guard as bench measures it: the recorded adapter on the base model, in full precision
(float32), on the processor. Any other way of running it, such as the graphics card of a Space or a smaller copy of
the model, takes its place only after compare.py has accepted its scores.
"""

import argparse
import math
import time
from collections.abc import Sequence
from dataclasses import dataclass, replace
from pathlib import Path
from typing import Protocol

from dir3_bench.adaption_run import RunRecord, load_record
from dir3_bench.cutoffs import CutoffsFile, read_cutoffs
from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.guards.small_guard import ScoredEmail, ScoreNotFinite, SmallGuard
from dir3_bench.paths import GUARD_RUN, bench_dir

MAX_CHARS = 20_000  # the longest text that anyone may ask about


QUOTE_LATE = "quote_late"  # there was no time left for the attack's words


class ScoringGuard(Protocol):
    """Any way of running the guard. `seconds` is how long it may take."""

    def score_one(self, text: str, seconds: float = math.inf) -> ScoredEmail: ...


@dataclass(frozen=True)
class GuardInfo:
    """Which guard answers, and how it is run."""

    adapter_sha256: str
    base_revision: str
    quote_from: float
    engine: str  # "reference", "zerogpu" or "llama-q8"


class GuardFailed(Exception):
    """The guard has no score for a text. The message says why and never holds the text."""


class TimedGuard(SmallGuard):
    """The small guard with a time limit.

    Without a graphics card the words of an order take longer than their score, and whoever asks waits for both. When
    the time is over the score goes out alone. A text that was not read to its end has none: GuardFailed.
    """

    # On the clock that `generate` stops by, so that both agree on when the time is over.
    ends_at = math.inf
    pass_seconds = 0.0  # what the slowest window took; nothing can stop the model while it reads one

    def score_one(self, text: str, seconds: float = math.inf) -> ScoredEmail:
        self.ends_at, self.pass_seconds = time.time() + seconds, 0.0
        return super().score_one(text)

    def _is_too_late(self) -> bool:
        """Whether another pass over a window would end after the time is over."""
        return time.time() + self.pass_seconds > self.ends_at

    def _last_logits(self, ids: list[int]):
        if self._is_too_late():
            raise GuardFailed("the time was over before the whole text was read")
        start = time.time()
        logits = super()._last_logits(ids)
        self.pass_seconds = max(self.pass_seconds, time.time() - start)
        return logits

    def _quotes(self, due: Sequence[tuple[list[int], str]]) -> list[tuple[str | None, str]]:
        late = [(None, QUOTE_LATE)] * len(due)
        if self._is_too_late():  # writing begins with reading the window once more
            return late
        left = self.ends_at - time.time()
        self.model.generation_config.max_time = None if left == math.inf else left
        found = super()._quotes(due)
        # An answer that was cut off may hold the first half of an order, which stands in the text as well.
        return late if time.time() > self.ends_at else found


def recorded_guard(models_dir: Path, cutoffs: Path) -> tuple[RunRecord, Path, CutoffsFile]:
    """The run record, the adapter's folder and the cut-offs. GuardUnavailable unless they belong together."""
    record, fixed = load_record(models_dir / f"{GUARD_RUN}.json"), read_cutoffs(cutoffs)
    if record.adapter is None:
        raise GuardUnavailable(f"{SmallGuard.name}: no adapter recorded")
    if fixed.adapter_sha256 != record.adapter.adapter_sha256:
        raise GuardUnavailable(f"{SmallGuard.name}: the cut-offs belong to another adapter")
    return record, models_dir / GUARD_RUN / "adapter", fixed


def load_reference(models_dir: Path, cutoffs: Path) -> tuple[TimedGuard, GuardInfo]:
    """The recorded guard, which quotes the attack's words from the lower cut-off on: a text below it is clear."""
    return _load(models_dir, cutoffs)


def load_for_card(models_dir: Path, cutoffs: Path) -> tuple[TimedGuard, GuardInfo]:
    """The same guard for a Space's graphics card, which is given out later and for a few seconds only.

    Nothing may be computed before that, so whoever gets the card has to call check_adapter_acts first.
    """
    guard, info = _load(models_dir, cutoffs, device="cuda", try_out=False)
    return guard, replace(info, engine="zerogpu")


def _load(models_dir: Path, cutoffs: Path, **options) -> tuple[TimedGuard, GuardInfo]:
    record, adapter_dir, fixed = recorded_guard(models_dir, cutoffs)
    guard = TimedGuard.from_record(record, adapter_dir, quote_from=fixed.low, **options)
    return guard, GuardInfo(record.adapter.adapter_sha256, record.base_revision, fixed.low, "reference")


def answer(guard: ScoringGuard, info: GuardInfo, text: str, seconds: float = math.inf) -> dict:
    """What a caller learns about a text. GuardFailed when the guard has no score for it."""
    try:
        scored = guard.score_one(text, seconds)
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
        default=bench / "results" / "guard" / "cutoffs_v2.json",
        help="the cut-offs that were fixed on dev",
    )
