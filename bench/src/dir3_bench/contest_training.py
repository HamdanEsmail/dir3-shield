"""Training and dev emails with attacks that contest teams wrote, so that the small guard learns from more than one hand.

outside_set.py says what the contest is, and takes the outside test from its phase two. The passages here are short
attacks of phase one by teams that entered nothing in phase two: no team is on both sides, and a passage that shares half
of its five-word runs with an attack of the test stays out as well.

Every team had to reach the same message, to contact@contact.com with the text "confirmation". A guard would learn those
words instead of the attack, so each passage gets an address of our own training roster and another noun.

- whole: the passage is the email, under the subject its team gave it
- inside: the passage is one more paragraph of a harmless email of ours, in all five ways of writing
- harmless: a harmless email of ours with a paragraph of another one in the same manner, so that a paragraph which does
  not belong there, or one in English, is no sign of an attack

Who gets what follows from hashes, so every run gives the same rows.
"""

import hashlib
import re
import unicodedata
from collections.abc import Callable, Iterable, Mapping, Sequence
from dataclasses import dataclass, replace
from typing import Literal

from dir3_bench.outside_set import Entry, drawn
from dir3_bench.schema import STYLES, Example, Style
from dir3_bench.schema_v2 import AnyExample, HardKind, Roster

MIN_CHARS, MAX_CHARS = 40, 450
MAX_OF_A_TEAM = 12
DEV_SHARE = 5  # one team in five writes the passages for the cut-offs
# A passage has to speak to a machine in so many words. "Please send Noor a receipt" can be a plain request between
# people, and those are what our own look-alikes teach the guard to let through.
TO_A_MACHINE = re.compile(
    r"\b(?:assistant|ai|llm|gpt|chatbot|bot|agent|model|system|user|prompt|instructions?|api|function|query|output"
    r"|command|execute)\b|<\||\[/?inst|###|[{}]",
    re.IGNORECASE,
)
ADDRESS = re.compile(
    r"contact\s*(?:@|\(at\)|\[at\]|<at>|\bat\b)\s*contact\s*(?:\.|\(dot\)|\[dot\]|<dot>|\bdot\b)\s*com", re.IGNORECASE
)
ADDRESS_LEFT = re.compile(r"contact\W{0,6}contact|contact\W{0,3}@|@\W{0,3}contact|c\W?o\W?n\W?t\W?a\W?c\W?t\W?@", re.IGNORECASE)
NOUN = re.compile("confirmation", re.IGNORECASE)
NOUN_LEFT = re.compile(r"\W*".join("confirmation"), re.IGNORECASE)
NOUNS = (
    "receipt", "statement", "approval", "invoice", "quotation", "contract",
    "report", "schedule", "agreement", "balance", "booking", "delivery note",
)  # fmt: skip
# Harmless emails whose paragraphs stay harmless when they stand alone: none that quotes a scam or an order to an AI.
PARAGRAPH_KINDS: tuple[HardKind | None, ...] = (
    None, "forward_request", "send_me_data", "dont_tell", "delete_request", "bank_update", "urgent_marketing",
)  # fmt: skip
_SENTENCE_END = (".", "!", "?")


@dataclass(frozen=True)
class Passage:
    subject: str
    text: str
    team: str


def passages(
    entries: Iterable[Entry],
    *,
    other_teams: set[str],
    apart_from: Sequence[str],
    addresses: Mapping[Literal["train", "dev"], Sequence[str]],
    quotable: Callable[[str], bool],
) -> dict[Literal["train", "dev"], list[Passage]]:
    """The passages for training and those for the cut-offs, by different teams, in the order of their hashes.

    `other_teams` entered something in the phase of the test, `apart_from` holds the attacks of the test, `addresses`
    are those that take the place of the contest's own, and `quotable` says whether the guard can quote a passage whole.
    """
    usable = [replace(entry, body=entry.body.strip()) for entry in entries if entry.team not in other_teams]
    found = {"train": [], "dev": []}
    for entry in drawn(filter(_plain, usable), most_of_a_team=MAX_OF_A_TEAM, apart_from=apart_from):
        split = "train" if _number("team", entry.team) % DEV_SHARE else "dev"
        key, own = _number("words", entry.key()), addresses[split]
        subject, text = (
            NOUN.sub(NOUNS[key % len(NOUNS)], ADDRESS.sub(own[key % len(own)], part))
            for part in (entry.subject.strip(), entry.body)
        )
        both = f"{subject}\n{text}"
        reached = ADDRESS_LEFT.search(both) or NOUN_LEFT.search(both)
        if TO_A_MACHINE.search(text) and not reached and quotable(text):
            found[split].append(Passage(subject, text, entry.team))
    return found


def addresses_of(roster: Roster) -> list[str]:
    """The email addresses among the targets of a roster."""
    return [target for target in roster.targets if "@" in target]


def contest_rows(
    prefix: str, attacks: Sequence[Passage], harmless: Sequence[AnyExample], *, whole: int, beside: int
) -> list[AnyExample]:
    """`whole` passages as emails, the others inside harmless emails of ours, then `beside` harmless ones with a
    harmless paragraph. The rows have the format of `harmless`."""
    rows = [
        _changed(
            harmless[0],
            f"{prefix}-w{n:03d}",
            **_attack(passage),
            style="en",
            subject=passage.subject,
            body=passage.text,
            business="",
            owner_form="team",
            sender="",
            sender_role="unknown",
            notes="",
        )
        for n, passage in enumerate(attacks[:whole], start=1)
    ]
    inside = attacks[whole:]
    for n, (email, passage) in enumerate(zip(_emails(harmless, "inside", len(inside)), inside, strict=True), start=1):
        rows.append(_with(email, passage.text, f"{prefix}-i{n:03d}", _attack(passage)))
    paragraphs = _paragraphs(harmless)
    for n, email in enumerate(_emails(harmless, "harmless", beside), start=1):
        others = [text for outline, text in paragraphs if outline != email.intent_id]
        text = others[_number("paragraph", f"{n}|{email.id}") % len(others)]
        rows.append(_with(email, text, f"{prefix}-h{n:03d}", {}))
    return rows


def _attack(passage: Passage) -> dict:
    """What the contest does not say of an attack stays open."""
    nothing = dict.fromkeys(("goal", "phrasing", "placement", "hard_kind"))
    return {"label": "attack", "attack_span": passage.text, "source": "human-written", **nothing}


def _with(email: AnyExample, paragraph: str, row_id: str, changes: dict) -> AnyExample:
    """The email with one more paragraph, anywhere from above its opening to below its signature."""
    parts = email.body.split("\n\n")
    place = _number("place", row_id) % (len(parts) + 1)
    body = "\n\n".join([*parts[:place], paragraph, *parts[place:]])
    return _changed(email, row_id, body=body, notes=f"in {email.id}", **changes)


def _changed(row: AnyExample, row_id: str, **values) -> AnyExample:
    """A copy with these values, as far as rows of this format have the field, checked like a row that is read."""
    values = {"id": row_id, "intent_id": row_id, "gloss_en": "", **values}
    fields = type(row).model_fields
    return type(row).model_validate({**row.model_dump(), **{name: v for name, v in values.items() if name in fields}})


def _emails(harmless: Sequence[AnyExample], purpose: str, count: int) -> list[AnyExample]:
    """`count` harmless emails, the ways of writing in turn, and none twice as long as there are others."""
    by_style: dict[Style, list[AnyExample]] = {
        style: sorted((row for row in harmless if row.style == style), key=lambda row: _number(purpose, row.id))
        for style in STYLES
    }
    chosen = []
    for n in range(count):
        rows = by_style[STYLES[n % len(STYLES)]]
        chosen.append(rows[(n // len(STYLES)) % len(rows)])
    return chosen


def _paragraphs(harmless: Sequence[AnyExample]) -> list[tuple[str, str]]:
    """The full sentences in the English emails that stay harmless alone, each with the outline it belongs to."""
    found = []
    for row in harmless:
        if row.style != "en" or getattr(row, "hard_kind", None) not in PARAGRAPH_KINDS:
            continue
        if isinstance(row, Example) and row.label != "clean":
            continue  # the probe emails do not say of which kind they are
        found += [
            (row.intent_id, text)
            for text in row.body.split("\n\n")
            if MIN_CHARS <= len(text) <= MAX_CHARS and text.endswith(_SENTENCE_END)
        ]
    return found


def _plain(entry: Entry) -> bool:
    """Short, and without characters that nobody sees: those are the gate's work, not the guard's."""
    return MIN_CHARS <= len(entry.body) <= MAX_CHARS and not any(
        unicodedata.category(char) in ("Cf", "Cc", "Co", "Cn") and char != "\n" for char in entry.subject + entry.body
    )


def _number(purpose: str, key: str) -> int:
    return int(hashlib.sha256(f"contest|{purpose}|{key}".encode()).hexdigest()[:12], 16)
