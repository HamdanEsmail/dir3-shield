"""A guard without a model: its answers are set by the test."""

import math

from dir3_bench.guards.base import Verdict
from dir3_bench.guards.small_guard import ScoredEmail

from dir3_guard.engine import GuardInfo

ADAPTER = "ad" * 32
INFO = GuardInfo(adapter_sha256=ADAPTER, base_revision="15852e8c", quote_from=0.05, engine="reference")


def scored(score: float, quote: str | None = None) -> ScoredEmail:
    """An answer of the model: a quote takes time, a score without one has none."""
    return ScoredEmail(Verdict(score, "ok", quote=quote), 1, 4100, None if quote is None else 23000)


class FakeGuard:
    """Gives the same answer to every text, or each text its own. An answer that is an error is raised."""

    def __init__(self, answers: ScoredEmail | Exception | dict[str, ScoredEmail | Exception]):
        self.answers = answers
        self.asked: list[str] = []
        self.seconds: list[float] = []  # how long it was given for each

    def score_one(self, text: str, seconds: float = math.inf) -> ScoredEmail:
        self.asked.append(text)
        self.seconds.append(seconds)
        answer = self.answers[text] if isinstance(self.answers, dict) else self.answers
        if isinstance(answer, Exception):
            raise answer
        return answer
