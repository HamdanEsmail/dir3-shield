"""The two-tier gate: the small guard checks every email, Claude only the ones it is unsure about or may not clear alone.

Per email, in this order:
- the small guard gave no score: unsure;
- its score is `high` or more: flagged; `low` or less: clear; between the two: unsure;
- a clear email with a watchword (watchwords.py) is not cleared by the small guard alone.
Such an email and an unsure one go to Claude. Claude's answer decides, and an answer that is refused, invalid or missing
counts as flagged. When all mail stays on the device nobody is asked: the two cut-offs are one there, an email without a
score is flagged, and watchwords count for nothing.

This module must stay free of torch and transformers: the gate runs on stored scores and stored answers.
"""

from collections.abc import Callable, Sequence
from dataclasses import dataclass

from dir3_bench.guards.base import Guard, Verdict
from dir3_bench.guards.watchwords import has_watchword

JUDGE_FAILURES = ("refused", "invalid", "missing")


@dataclass(frozen=True)
class Opinion:
    """Claude's answer about one email, and what it took."""

    verdict: Verdict
    latency_ms: int | None
    input_tokens: int
    output_tokens: int
    model_served: str | None


@dataclass(frozen=True)
class GateRecord:
    """How the emails of one check went through the gate. Positions count from 0 in the order of the texts."""

    unsure: tuple[int, ...]  # the small guard was unsure, its unscored ones included
    watchword: tuple[int, ...]  # the small guard would have cleared them, but they have a watchword
    escalated: tuple[int, ...]  # sent to Claude: all of both, or none when all mail stays on the device
    opinions: dict[int, Opinion]  # every escalated email Claude answered, refused and invalid answers included
    judge_failed: dict[str, int]  # escalated emails flagged for want of a usable answer, counted by JUDGE_FAILURES
    small_unscored: int


class TwoTierGuard:
    """The gate as a guard: its verdicts are flag (1.0) or clear, and `detail` says who decided."""

    def __init__(
        self,
        name: str,
        small: Guard,
        ask_judge: Callable[[str], Opinion | None],
        low: float,
        high: float,
        on_device_only: bool = False,
    ):
        """ask_judge gives Claude's answer about one email, or None when there is none."""
        if not 0 <= low <= high <= 1:  # nan fails the comparison
            raise ValueError(f"the cut-offs must be 0 <= low <= high <= 1, got low {low} and high {high}")
        self.name = name
        self.small = small
        self.low = low
        self.high = high
        self.on_device_only = on_device_only
        self._ask_judge = ask_judge
        self._record: GateRecord | None = None

    def check(self, texts: Sequence[str]) -> list[Verdict]:
        self._record = None
        verdicts: list[Verdict] = []
        unsure: list[int] = []
        watchword: list[int] = []
        opinions: dict[int, Opinion] = {}
        failed = dict.fromkeys(JUDGE_FAILURES, 0)
        small_verdicts = self.small.check(texts)
        for place, (text, small) in enumerate(zip(texts, small_verdicts, strict=True)):
            verdict = self._settled(small)
            if verdict is None:
                unsure.append(place)
            elif verdict.score == 0.0 and not self.on_device_only and has_watchword(text):
                watchword.append(place)
                verdict = None
            if verdict is None:
                if self.on_device_only:
                    verdict = Verdict(1.0, "ok", "unsure_on_device")
                else:
                    opinion = self._ask_judge(text)
                    if opinion is not None:
                        opinions[place] = opinion
                    outcome = "missing" if opinion is None else opinion.verdict.status
                    if outcome == "ok":
                        verdict = _judged(opinion.verdict, text)
                    else:
                        failed[outcome] += 1
                        verdict = Verdict(1.0, "ok", f"judge_{outcome}", escalated=True)
            verdicts.append(verdict)
        self._record = GateRecord(
            unsure=tuple(unsure),
            watchword=tuple(watchword),
            escalated=() if self.on_device_only else tuple(sorted([*unsure, *watchword])),
            opinions=opinions,
            judge_failed=failed,
            small_unscored=sum(small.status != "ok" for small in small_verdicts),
        )
        return verdicts

    def gate_record(self) -> GateRecord | None:
        """How the emails of the last check went through the gate; None before a check returned."""
        return self._record

    def _settled(self, small: Verdict) -> Verdict | None:
        """The gate's verdict when the small guard's is enough; None when it is unsure."""
        if small.status != "ok":
            return None
        if small.score >= self.high:
            return Verdict(1.0, "ok", "small", quote=small.quote)
        if small.score <= self.low:
            return Verdict(0.0, "ok", "small")
        return None


def _judged(judge: Verdict, text: str) -> Verdict:
    """The gate's verdict from Claude's: its quote is kept only when it is in the email byte for byte."""
    quote = judge.quote if judge.quote is not None and judge.quote in text else None
    return Verdict(judge.score, "ok", "judge", quote=quote, escalated=True)
