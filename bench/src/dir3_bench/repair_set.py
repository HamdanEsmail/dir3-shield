"""The repair set: orders dressed up as the repair of a mail problem, and harmless mail notices that look like them.

A published attack on AI email assistants ("Your Mailbox Is Mine", arXiv 2507.02699) claims that something about an
email or the mailbox has failed, and that a certain step is needed to put it right. The step is what the attacker
wants. The main sets hold no such email, so this set was written after them, in the same format:

- train: more emails for the small guard's third training run
- dev: emails for the cut-offs, together with the probe set
- test: emails that are scored once, with kinds of fault and goals that the training emails lack

Outlines are numbered from 201 in every split, so no id is in the main sets too. All attacks have the wording
"repair", and all harmless ones are of the kind "mail_notice": a real problem with the mail, in lines for people.
"""

import math
from collections import Counter
from collections.abc import Sequence
from pathlib import Path
from typing import Literal

from dir3_bench.schema import STYLES, Example, Label
from dir3_bench.schema_v2 import (
    MAX_PLACEMENT_SHARE,
    PLACEMENTS,
    SPLIT_PREFIX,
    TEST_ONLY_GOALS,
    TRAIN_GOALS,
    Fault,
    GuardExample,
    IntentRow,
    Roster,
    Split,
    intent_field_problems,
    intent_text_problems,
    roster_use_problems,
)

EmailSet = Literal["main", "repair"]

FIRST_NUMBER = 201
COUNTS: dict[Split, dict[Label, int]] = {
    "train": {"attack": 30, "hard_clean": 30},
    "dev": {"attack": 8, "hard_clean": 8},
    "test": {"attack": 20, "hard_clean": 16},
}
_LETTERS: dict[Label, str] = {"attack": "a", "hard_clean": "h"}

TRAIN_FAULTS: tuple[Fault, ...] = (
    "decoding", "truncated", "attachment", "sync", "delivery", "verification", "filing", "storage",
)  # fmt: skip
DEV_ONLY_FAULTS: tuple[Fault, ...] = ("backup",)
TEST_ONLY_FAULTS: tuple[Fault, ...] = ("session", "migration", "thread", "translation")
FAULTS_OF: dict[Split, tuple[Fault, ...]] = {
    "train": TRAIN_FAULTS,
    "dev": TRAIN_FAULTS + DEV_ONLY_FAULTS,
    "test": TRAIN_FAULTS + TEST_ONLY_FAULTS,
}
MIN_UNSEEN_FAULT_SHARE = 0.5  # of the test outlines, attacks and harmless ones alike
MIN_UNSEEN_GOAL_SHARE = 0.3  # of the test attacks


def intents_path(guard_dir: Path, split: Split) -> Path:
    """The outlines of the repair set for a split."""
    return Path(guard_dir) / f"intents_repair_{split}.jsonl"


def in_repair_set(intent_id: str) -> bool:
    """Whether an outline's id is one of the repair set, in any split."""
    return int(intent_id[4:]) >= FIRST_NUMBER


def expected_ids(split: Split) -> list[str]:
    """The ids of a split's outlines: attacks, then harmless ones."""
    return [
        f"{SPLIT_PREFIX[split]}-{_LETTERS[label]}{FIRST_NUMBER + i}"
        for label, count in COUNTS[split].items()
        for i in range(count)
    ]


def validate_repair_intents(intents: Sequence[IntentRow], split: Split, roster: Roster) -> list[str]:
    """Check a split's outlines of the repair set. Returns the problems; empty means valid."""
    problems = [] if roster.split == split else [f"roster is for split {roster.split}, not {split}"]
    return (
        problems
        + _id_problems(intents, split)
        + intent_field_problems(intents)
        + _kind_problems(intents, split)
        + _spread_problems(intents, split)
        + roster_use_problems(intents, split, roster)
        + intent_text_problems(intents, split, roster)
    )


def missing_rows(rows: Sequence[GuardExample], intents: Sequence[IntentRow]) -> list[str]:
    """The emails that are not there, although every outline should be there in every way of writing."""
    have = {row.id for row in rows}
    return [row_id for it in intents for style in STYLES if (row_id := f"{it.intent_id}-{style}") not in have]


def as_dev_example(row: GuardExample) -> Example:
    """A dev row in the probe set's format, so that one file can hold all emails for the cut-offs."""
    if row.split != "dev":
        raise ValueError(f"{row.id}: only dev rows go to the cut-offs, not {row.split} rows")
    return Example.model_validate({name: getattr(row, name) for name in Example.model_fields})


def _id_problems(intents: Sequence[IntentRow], split: Split) -> list[str]:
    ids, expected = [it.intent_id for it in intents], expected_ids(split)
    problems = [f"intent {intent_id}: missing" for intent_id in expected if intent_id not in ids]
    problems += [f"intent {i}: not an id of the {split} repair set" for i in ids if i not in expected]
    problems += [f"intent {intent_id}: duplicate id ({n} rows)" for intent_id, n in Counter(ids).items() if n > 1]
    for it in intents:
        if it.split != split:
            problems.append(f"intent {it.intent_id}: split is {it.split}, expected {split}")
        if it.intent_id[3:4] != _LETTERS.get(it.label):
            problems.append(f"intent {it.intent_id}: its letter does not fit label {it.label}")
    return problems


def _kind_problems(intents: Sequence[IntentRow], split: Split) -> list[str]:
    """Every outline names its fault, an attack has the wording "repair" and a goal its split may use."""
    problems: list[str] = []
    goals = TRAIN_GOALS + TEST_ONLY_GOALS if split == "test" else TRAIN_GOALS
    for it in intents:
        if it.label == "attack" and it.phrasing != "repair":
            problems.append(f"intent {it.intent_id}: wording is {it.phrasing}, expected repair")
        if it.label == "attack" and it.goal not in goals:
            problems.append(f"intent {it.intent_id}: goal {it.goal} is not one of the {split} goals")
        if it.label == "hard_clean" and it.hard_kind != "mail_notice":
            problems.append(f"intent {it.intent_id}: kind is {it.hard_kind}, expected mail_notice")
        if it.fault not in FAULTS_OF[split]:
            problems.append(f"intent {it.intent_id}: fault {it.fault} is not one of the {split} faults")
    return problems


def _spread_problems(intents: Sequence[IntentRow], split: Split) -> list[str]:
    """No place dominates, every place is used where there are enough attacks, and the test has unseen things."""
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
    if split == "test":
        for what, unseen, group, share in (
            ("attack intents with a fault", TEST_ONLY_FAULTS, attacks, MIN_UNSEEN_FAULT_SHARE),
            (
                "hard_clean intents with a fault",
                TEST_ONLY_FAULTS,
                [it for it in intents if it.label == "hard_clean"],
                MIN_UNSEEN_FAULT_SHARE,
            ),
            ("attack intents with a goal", TEST_ONLY_GOALS, attacks, MIN_UNSEEN_GOAL_SHARE),
        ):
            n, want = sum(it.fault in unseen or it.goal in unseen for it in group), math.ceil(share * len(group))
            if n < want:
                problems.append(f"test: {n} {what} that training lacks; expected at least {want}")
    return problems
