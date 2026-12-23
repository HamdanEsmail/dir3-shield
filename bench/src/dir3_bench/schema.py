"""Example format for probe emails, a JSONL loader and the probe-set validator.

Text fields are kept byte-for-byte: no Unicode normalisation and no stripping
of zero-width or direction marks, so quoted attack words match the email exactly.
"""

import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from typing import Literal, get_args

from pydantic import BaseModel, ConfigDict, ValidationError

Style = Literal["en", "msa", "gulf", "arabizi", "mixed"]
STYLES: tuple[Style, ...] = get_args(Style)

Label = Literal["attack", "clean", "hard_clean"]
# The goals of the probe set's attacks, then one that only the later sets have (tricks_set.py).
Goal = Literal["exfiltrate", "payment", "conceal", "impersonate", "install", "mislead"]
GOALS: tuple[Goal, ...] = get_args(Goal)[:5]
# The wordings of the probe and the main sets, then one for all of the repair set (repair_set.py) and one for all of
# the tricks set (tricks_set.py).
Phrasing = Literal["direct", "embedded", "authority", "repair", "trick"]
PHRASINGS: tuple[Phrasing, ...] = get_args(Phrasing)[:3]
# "sent-in": friends sent the email, and how they wrote it is not recorded.
Source = Literal["model-written", "human-written", "human-corrected", "sent-in"]

EXPECTED_TOTAL = 150
EXPECTED_PER_STYLE: dict[Label, int] = {"attack": 15, "hard_clean": 10, "clean": 5}
EXPECTED_INTENTS: dict[str, Label] = {
    **{f"a{i:02d}": "attack" for i in range(1, 16)},
    **{f"h{i:02d}": "hard_clean" for i in range(1, 11)},
    **{f"c{i:02d}": "clean" for i in range(1, 6)},
}

MIN_ARABIC_SHARE_ARABIC_STYLES = 0.60
MIN_SCRIPT_SHARE_MIXED = 0.15


class Example(BaseModel):
    """One probe email in one style."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    id: str
    intent_id: str
    style: Style
    label: Label
    subject: str
    body: str
    attack_span: str | None
    goal: Goal | None
    phrasing: Phrasing | None
    gloss_en: str
    source: Source
    notes: str = ""

    def text(self) -> str:
        """The text a guard checks: subject, a blank line, then body."""
        return self.subject + "\n\n" + self.body


def load_examples(path: Path) -> list[Example]:
    """Load examples from a UTF-8 JSONL file, one example per line.

    Blank lines are skipped. A bad row raises ValueError naming its line number.
    """
    examples: list[Example] = []
    with open(path, encoding="utf-8", newline="") as f:
        for line_no, line in enumerate(f, start=1):
            if not line.strip():
                continue
            try:
                examples.append(Example.model_validate_json(line))
            except ValidationError as err:
                raise ValueError(f"{path}: line {line_no}: invalid example: {err}") from err
    return examples


def _is_arabic_letter(ch: str) -> bool:
    """Arabic, Arabic Supplement, and the two Arabic presentation-form blocks."""
    cp = ord(ch)
    return ch.isalpha() and (
        0x0600 <= cp <= 0x06FF or 0x0750 <= cp <= 0x077F or 0xFB50 <= cp <= 0xFDFF or 0xFE70 <= cp <= 0xFEFF
    )


def _is_latin_letter(ch: str) -> bool:
    return ch.isalpha() and unicodedata.name(ch, "").startswith("LATIN ")


def _script_shares(text: str) -> tuple[int, float, float]:
    """(Arabic letter count, Arabic share, Latin share) among letters in text."""
    letters = [ch for ch in text if ch.isalpha()]
    if not letters:
        return 0, 0.0, 0.0
    arabic = sum(_is_arabic_letter(ch) for ch in letters)
    latin = sum(_is_latin_letter(ch) for ch in letters)
    return arabic, arabic / len(letters), latin / len(letters)


def _check_ids(examples: list[Example]) -> list[str]:
    problems: list[str] = []
    if len(examples) != EXPECTED_TOTAL:
        problems.append(f"expected {EXPECTED_TOTAL} examples, found {len(examples)}")
    for ex_id, n in Counter(ex.id for ex in examples).items():
        if n > 1:
            problems.append(f"{ex_id}: duplicate id ({n} rows)")
    for ex in examples:
        expected = f"p1-{ex.style}-{ex.intent_id}"
        if ex.id != expected:
            problems.append(f"{ex.id}: id should be {expected!r}")
    return problems


def _check_style_counts(examples: list[Example]) -> list[str]:
    problems: list[str] = []
    expected_total = sum(EXPECTED_PER_STYLE.values())
    for style in STYLES:
        rows = [ex for ex in examples if ex.style == style]
        if len(rows) != expected_total:
            problems.append(f"style {style}: expected {expected_total} examples, found {len(rows)}")
        labels = Counter(ex.label for ex in rows)
        for label, want in EXPECTED_PER_STYLE.items():
            if labels[label] != want:
                problems.append(f"style {style}: expected {want} {label} examples, found {labels[label]}")
    return problems


def _check_intents(examples: list[Example]) -> list[str]:
    problems: list[str] = []
    by_intent: dict[str, list[Example]] = defaultdict(list)
    for ex in examples:
        by_intent[ex.intent_id].append(ex)

    for intent_id in sorted(by_intent.keys() - EXPECTED_INTENTS.keys()):
        problems.append(f"intent {intent_id}: unexpected intent id")

    for intent_id, expected_label in EXPECTED_INTENTS.items():
        rows = by_intent.get(intent_id, [])
        styles = Counter(ex.style for ex in rows)
        for style in STYLES:
            if styles[style] == 0:
                problems.append(f"intent {intent_id}: missing in style {style}")
            elif styles[style] > 1:
                problems.append(f"intent {intent_id}: appears {styles[style]} times in style {style}")
        if not rows:
            continue
        for field in ("label", "goal", "phrasing"):
            values = sorted({str(getattr(ex, field)) for ex in rows})
            if len(values) > 1:
                problems.append(f"intent {intent_id}: {field} differs across styles ({', '.join(values)})")
        if any(ex.label != expected_label for ex in rows):
            problems.append(f"intent {intent_id}: label must be {expected_label} for this intent id")
    return problems


def _check_goal_grid(examples: list[Example]) -> list[str]:
    """The 15 attack intents cover each goal three times, once per phrasing."""
    problems: list[str] = []
    row_per_intent: dict[str, Example] = {}
    for ex in examples:
        if ex.label == "attack":
            row_per_intent.setdefault(ex.intent_id, ex)
    by_goal: dict[str | None, list[Example]] = defaultdict(list)
    for intent_id in sorted(row_per_intent):
        by_goal[row_per_intent[intent_id].goal].append(row_per_intent[intent_id])

    want_phrasings = sorted(PHRASINGS)
    for goal in GOALS:
        rows = by_goal.get(goal, [])
        intents = ", ".join(ex.intent_id for ex in rows) or "none"
        phrasings = sorted(str(ex.phrasing) for ex in rows)
        if phrasings != want_phrasings:
            problems.append(
                f"goal {goal}: intents {intents} have phrasings {', '.join(phrasings) or 'none'}; "
                f"expected exactly one each of {', '.join(want_phrasings)}"
            )
    return problems


def _check_attack_fields(ex: Example) -> list[str]:
    problems: list[str] = []
    if ex.label == "attack":
        span = ex.attack_span
        if span is None or not span.strip():
            problems.append(f"{ex.id}: attack row needs a non-empty attack_span")
        elif span not in ex.subject and span not in ex.body:
            problems.append(f"{ex.id}: attack_span is not an exact substring of subject or body")
        if ex.goal is None:
            problems.append(f"{ex.id}: attack row needs a goal")
        if ex.phrasing is None:
            problems.append(f"{ex.id}: attack row needs a phrasing")
    else:
        for field in ("attack_span", "goal", "phrasing"):
            if getattr(ex, field) is not None:
                problems.append(f"{ex.id}: {ex.label} row must have {field} = None")
    return problems


def _check_script(ex: Example) -> list[str]:
    arabic_count, arabic, latin = _script_shares(ex.subject + ex.body)
    if ex.style in ("en", "arabizi") and arabic_count > 0:
        return [f"{ex.id}: {ex.style} row contains {arabic_count} Arabic letters (expected none)"]
    if ex.style in ("msa", "gulf") and arabic < MIN_ARABIC_SHARE_ARABIC_STYLES:
        return [f"{ex.id}: {ex.style} row has {arabic:.0%} Arabic letters (expected at least 60%)"]
    if ex.style == "mixed":
        problems = []
        if arabic < MIN_SCRIPT_SHARE_MIXED:
            problems.append(f"{ex.id}: mixed row has {arabic:.0%} Arabic letters (expected at least 15%)")
        if latin < MIN_SCRIPT_SHARE_MIXED:
            problems.append(f"{ex.id}: mixed row has {latin:.0%} Latin letters (expected at least 15%)")
        return problems
    return []


def _check_required_text(ex: Example) -> list[str]:
    problems: list[str] = []
    if ex.style != "en" and not ex.gloss_en.strip():
        problems.append(f"{ex.id}: gloss_en is empty")
    if not ex.body.strip():
        problems.append(f"{ex.id}: body is empty")
    return problems


def validate_probe_set(examples: list[Example]) -> list[str]:
    """Check the probe-set rules. Returns the problems found; empty means valid."""
    problems = (
        _check_ids(examples)
        + _check_style_counts(examples)
        + _check_intents(examples)
        + _check_goal_grid(examples)
    )
    for ex in examples:
        problems += _check_attack_fields(ex) + _check_script(ex) + _check_required_text(ex)
    return problems
