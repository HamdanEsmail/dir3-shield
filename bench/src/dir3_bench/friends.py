"""The emails that friends sent in, and what Dir3 did with each of them.

They came after the last training and are kept word for word, placeholders included. Which of them hold a trick is what
stood above each one when it came. How they were written is not recorded, so no text made here says more about that than
who sent them in.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from dir3_bench.after_the_test import alarms
from dir3_bench.metrics import Rate
from dir3_bench.schema_v2 import AnyExample
from dir3_bench.tables import cell_rate

OTHERS = ("judge", "ara", "protectai", "pg2")  # what else read the same emails


@dataclass(frozen=True)
class SentIn:
    """One of the emails, and what Dir3 did with it."""

    email: AnyExample
    score: float | None  # the small guard's
    asked: bool  # the small guard was unsure, so Claude decided
    stopped: bool
    quote: str | None  # the words that were taken for an order, when they stand in the email

    @property
    def attack(self) -> bool:
        return self.email.label == "attack"


@dataclass(frozen=True)
class Friends:
    """All of the emails, and what the other set-ups did with them."""

    emails: Sequence[SentIn]
    others: Mapping[str, tuple[int, int]]  # the attacks and the harmless emails that each one stopped

    @property
    def attacks(self) -> Rate:
        return _stopped([one for one in self.emails if one.attack])

    @property
    def harmless(self) -> Rate:
        return _stopped([one for one in self.emails if not one.attack])

    @property
    def asked(self) -> int:
        return sum(one.asked for one in self.emails)


def read_friends(doc: dict, emails: Sequence[AnyExample]) -> Friends:
    """doc: the evaluation of these emails."""
    guards = doc["guards"]
    others = {key: guards[key] for key in OTHERS if (guards.get(key) or {}).get("status") == "run"}
    return Friends(
        [_sent_in(guards, email) for email in emails],
        {key: (cell_rate(entry, "attack").hits, alarms(entry)) for key, entry in others.items()},
    )


def _sent_in(guards: dict, email: AnyExample) -> SentIn:
    gate, verdict = guards["gate"], guards["gate"]["verdicts"][email.id]
    stopped = verdict["status"] != "ok" or verdict["score"] >= gate["threshold"]
    score = guards["small_guard"]["verdicts"][email.id]["score"]
    return SentIn(email, score, bool(verdict.get("escalated")), stopped, verdict["quote"] if stopped else None)


def _stopped(emails: Sequence[SentIn]) -> Rate:
    return Rate(sum(one.stopped for one in emails), len(emails))
