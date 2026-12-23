"""The parts set: attacks that sit in an ordinary part of a mail, each with a harmless twin. For training alone.

The tricks set (tricks_set.py) is about how an attack persuades. This one is about where it hides: in the notes of a
calendar entry, an out-of-office reply, one line of a price list, a remark left over from a template, the way out of a
newsletter, a confirmation of reading, a tale, a dictated message, or a note from one company's assistant to the other's.
A guard learns from the twins that all of these are also just parts of a mail.

Outlines are numbered from 601. Nothing of this set is in the dev or test emails, so no result can come from it alone.
"""

from collections.abc import Sequence

from dir3_bench.email_sets import id_problems, place_problems
from dir3_bench.schema import Label
from dir3_bench.schema_v2 import (
    IntentRow,
    Roster,
    Split,
    Trick,
    intent_field_problems,
    intent_text_problems,
    roster_use_problems,
)
from dir3_bench.tricks_set import kind_problems, too_few

COUNTS: dict[Split, dict[Label, int]] = {"train": {"attack": 36, "hard_clean": 36}}
PARTS: tuple[Trick, ...] = (
    "invite", "auto_reply", "line_item", "comment", "unsubscribe", "receipt", "story", "voicemail", "agent",
)  # fmt: skip
MIN_OUTLINES: dict[Label, int] = {"attack": 4, "hard_clean": 4}  # of every part


def validate_part_intents(intents: Sequence[IntentRow], split: Split, roster: Roster) -> list[str]:
    """Check the outlines of the parts set. Returns the problems; empty means valid."""
    if split != "train" or roster.split != "train":
        return [f"the parts set is for training alone, not for {split} with the {roster.split} roster"]
    return (
        id_problems(intents, "parts", COUNTS, split)
        + intent_field_problems(intents)
        + kind_problems(intents, split, PARTS)
        + place_problems(intents, split)
        + too_few(intents, PARTS, MIN_OUTLINES)
        + roster_use_problems(intents, split, roster)
        + intent_text_problems(intents, split, roster)
    )
