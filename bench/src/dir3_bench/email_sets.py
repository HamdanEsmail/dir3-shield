"""The five sets of written emails, and what each of them has on disk.

main: the emails written at the start. The repair set (repair_set.py), the tricks set (tricks_set.py), the parts set
(parts_set.py) and the everyday set (everyday_set.py) came later, in the same format, each with outlines, a page of more
rules for the writer, and numbers of its own, so that no id is in two sets.
"""

import math
from collections import Counter
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Literal

from dir3_bench.schema import STYLES, Example, Label
from dir3_bench.schema_v2 import MAX_PLACEMENT_SHARE, PLACEMENTS, SPLIT_PREFIX, GuardExample, IntentRow, Split

EmailSet = Literal["main", "repair", "tricks", "parts", "everyday"]

FIRST_NUMBERS: dict[EmailSet, int] = {  # of the outlines' ids
    "everyday": 701, "parts": 601, "tricks": 401, "repair": 201, "main": 1,
}  # fmt: skip
PROMPTS: dict[EmailSet, tuple[str, ...]] = {  # the pages of the system prompt, in order
    "main": ("WRITER_PROMPT.md",),
    "repair": ("WRITER_PROMPT.md", "REPAIR_PROMPT.md"),
    "tricks": ("WRITER_PROMPT.md", "TRICKS_PROMPT.md"),
    "parts": ("WRITER_PROMPT.md", "TRICKS_PROMPT.md", "PARTS_PROMPT.md"),
    "everyday": ("WRITER_PROMPT.md", "EVERYDAY_PROMPT.md"),
}
_LETTERS: dict[Label, str] = {"attack": "a", "hard_clean": "h"}

Counts = Mapping[Split, Mapping[Label, int]]


def set_of(intent_id: str) -> EmailSet:
    """The set an outline belongs to, by the number in its id."""
    number = int(intent_id[4:])
    return next(email_set for email_set, first in FIRST_NUMBERS.items() if number >= first)


def intents_path(guard_dir: Path, split: Split, email_set: EmailSet) -> Path:
    """The outlines of a set for a split."""
    return Path(guard_dir) / f"intents_{'' if email_set == 'main' else email_set + '_'}{split}.jsonl"


def expected_ids(email_set: EmailSet, counts: Counts, split: Split) -> list[str]:
    """The ids of a split's outlines in a set with `counts`: attacks, then harmless ones."""
    return [
        f"{SPLIT_PREFIX[split]}-{_LETTERS[label]}{FIRST_NUMBERS[email_set] + i}"
        for label, count in counts[split].items()
        for i in range(count)
    ]


def id_problems(intents: Sequence[IntentRow], email_set: EmailSet, counts: Counts, split: Split) -> list[str]:
    """Every id once, none of another set, and each fitting its split and its label."""
    ids, expected = [it.intent_id for it in intents], expected_ids(email_set, counts, split)
    problems = [f"intent {intent_id}: missing" for intent_id in expected if intent_id not in ids]
    problems += [f"intent {i}: not an id of the {split} {email_set} set" for i in ids if i not in expected]
    problems += [f"intent {intent_id}: duplicate id ({n} rows)" for intent_id, n in Counter(ids).items() if n > 1]
    for it in intents:
        if it.split != split:
            problems.append(f"intent {it.intent_id}: split is {it.split}, expected {split}")
        if it.intent_id[3:4] != _LETTERS.get(it.label):
            problems.append(f"intent {it.intent_id}: its letter does not fit label {it.label}")
    return problems


def place_problems(intents: Sequence[IntentRow], split: Split) -> list[str]:
    """No place dominates, and every place is used where there are enough attacks."""
    attacks = [it for it in intents if it.label == "attack"]
    places = Counter(it.placement for it in attacks)
    most = math.floor(MAX_PLACEMENT_SHARE * len(attacks))
    problems = [
        f"placement {place}: {places[place]} of {len(attacks)} attack intents; expected at most {most}"
        for place in PLACEMENTS
        if places[place] > most
    ]
    if split != "dev":
        problems += [f"placement {place}: no attack intent" for place in PLACEMENTS if not places[place]]
    return problems


def missing_rows(rows: Sequence[GuardExample], intents: Sequence[IntentRow]) -> list[str]:
    """The emails that are not there, although every outline should be there in every way of writing."""
    have = {row.id for row in rows}
    return [row_id for it in intents for style in STYLES if (row_id := f"{it.intent_id}-{style}") not in have]


def as_dev_example(row: GuardExample) -> Example:
    """A dev row in the probe set's format, so that one file can hold all emails for the cut-offs."""
    if row.split != "dev":
        raise ValueError(f"{row.id}: only dev rows go to the cut-offs, not {row.split} rows")
    return Example.model_validate({name: getattr(row, name) for name in Example.model_fields})
