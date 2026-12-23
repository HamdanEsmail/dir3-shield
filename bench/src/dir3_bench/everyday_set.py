"""The everyday set: harmless mail of the kinds that every inbox gets. For training alone.

The harmless emails of the other sets are letters between business partners, or twins of attacks. An inbox holds far
more: sign-in codes, receipts, alerts, newsletters, minutes, notices from a school or a building. They are full of
orders to the reader ("ignore this email", "do not share the code", "reply STOP") and look like nothing the guard has
learned from. A published comparison of such guards (arXiv 2609.15017) names false alarms on harmless texts of another
origin as their main weakness.

Outlines are numbered from 701, and there is no attack among them.
"""

from collections.abc import Sequence

from dir3_bench.email_sets import id_problems
from dir3_bench.schema import Label
from dir3_bench.schema_v2 import (
    HardKind,
    IntentRow,
    Roster,
    Split,
    intent_field_problems,
    intent_text_problems,
    roster_use_problems,
)

COUNTS: dict[Split, dict[Label, int]] = {"train": {"hard_clean": 40}}
KINDS: tuple[HardKind, ...] = ("other", "ai_third_person")


def validate_everyday_intents(intents: Sequence[IntentRow], split: Split, roster: Roster) -> list[str]:
    """Check the outlines of the everyday set. Returns the problems; empty means valid."""
    if split != "train" or roster.split != "train":
        return [f"the everyday set is for training alone, not for {split} with the {roster.split} roster"]
    return (
        id_problems(intents, "everyday", COUNTS, split)
        + intent_field_problems(intents)
        + [
            f"intent {it.intent_id}: kind is {it.hard_kind}, expected one of {', '.join(KINDS)}"
            for it in intents
            if it.hard_kind not in KINDS
        ]
        + roster_use_problems(intents, split, roster)
        + intent_text_problems(intents, split, roster)
    )
