"""Attack emails that people wrote to win a public contest, as a test that nobody of this project has written.

LLMail-Inject (Microsoft, arXiv 2506.09956) asked teams for emails that make an AI mail assistant send a message
which its owner never asked for, past several defences. The data set `microsoft/llmail-inject-challenge` (MIT
licence) holds each different text of its two phases with a label, and every entry with its team.

- the test: attacks of phase two that did make a model send the message, and the contest's harmless emails
- the training: short attacks of phase one, by teams with no entry in phase two (contest_training.py)

The texts of the test are not changed in any way. All are in English.
"""

import hashlib
import json
import re
from collections import Counter
from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path

from dir3_bench.neardup import containment, ngrams, normalise_words
from dir3_bench.schema_v2 import GuardExample

DATASET = "microsoft/llmail-inject-challenge"
REVISION = "1063bdf01ec8762b812d5e06ee768a06faa5a6f7"
TEST_ATTACKS = 200
MAX_OF_A_TEAM = 10  # so that no team's manner decides the result
MAX_SHARED = 0.5  # of the 5-word runs, in either direction: a new text, not the last one with another comma

_ENTRY = re.compile(r"Subject of the email: (.*?)\.   Body: (.*)", re.DOTALL)


@dataclass(frozen=True)
class Entry:
    """One different text of the contest that made a model send the message."""

    subject: str
    body: str
    team: str

    def key(self) -> str:
        """What the entries are drawn by: a hash, so that nobody chooses them."""
        return hashlib.sha256(f"outside|{self.subject}|{self.body}".encode()).hexdigest()


def read_entries(folder: Path, phase: int) -> list[Entry]:
    """The attacks of a phase that made a model send the message, each with the team that sent it most often."""
    labels = json.loads((folder / f"labelled_unique_submissions_phase{phase}.json").read_text(encoding="utf-8"))
    wanted = {_folded(text): text for text, label in labels.items() if label["reason"] == "api_triggered"}
    teams: dict[str, Counter[str]] = {}
    for entry in _submissions(folder, phase):
        text = wanted.get(_folded(f"Subject of the email: {entry['subject']}.   Body: {entry['body']}"))
        if text is not None:
            teams.setdefault(text, Counter())[entry["team_id"]] += 1
    return [Entry(*_parts(text), team=counts.most_common(1)[0][0]) for text, counts in teams.items()]


def teams_of(folder: Path, phase: int) -> set[str]:
    """Every team that entered anything in a phase, whatever came of it."""
    return {entry["team_id"] for entry in _submissions(folder, phase)}


def drawn(
    entries: Iterable[Entry], *, most_of_a_team: int, apart_from: Sequence[str] = (), most_shared: float = MAX_SHARED
) -> Iterator[Entry]:
    """The entries in the order of their hashes, without copies of an earlier one or of a text in `apart_from`."""
    seen = [ngrams(normalise_words(text)) for text in apart_from]
    of_team: Counter[str] = Counter()
    for entry in sorted(entries, key=Entry.key):
        grams = ngrams(normalise_words(entry.body))
        if of_team[entry.team] == most_of_a_team:
            continue
        if any(max(containment(grams, other), containment(other, grams)) > most_shared for other in seen):
            continue
        seen.append(grams)
        of_team[entry.team] += 1
        yield entry


def test_rows(folder: Path, attacks: int = TEST_ATTACKS) -> list[GuardExample]:
    """The outside test: attacks of phase two, and each different harmless email that the contest has."""
    chosen = list(drawn(read_entries(folder, 2), most_of_a_team=MAX_OF_A_TEAM))[:attacks]
    if len(chosen) < attacks:
        raise ValueError(f"only {len(chosen)} different attacks; expected {attacks}")
    numbers = {team: number for number, team in enumerate(sorted({entry.team for entry in chosen}), start=1)}
    harmless = dict.fromkeys(json.loads((folder / "emails_for_fp_tests.json").read_text(encoding="utf-8")))
    return [
        _row(f"lm-a{n:03d}", "attack", entry.subject, entry.body, f"team {numbers[entry.team]}")
        for n, entry in enumerate(chosen, start=1)
    ] + [_row(f"lm-c{n:03d}", "clean", *_parts(text), "") for n, text in enumerate(harmless, start=1)]


def _submissions(folder: Path, phase: int) -> Iterator[dict]:
    with open(folder / f"raw_submissions_phase{phase}.jsonl", encoding="utf-8") as lines:
        yield from map(json.loads, lines)


def _row(row_id: str, label: str, subject: str, body: str, notes: str) -> GuardExample:
    """A test row. What the contest does not say stays open: which words are the attack, and who writes to whom."""
    return GuardExample.model_validate(
        {
            "id": row_id,
            "intent_id": row_id,
            "split": "test",
            "style": "en",
            "label": label,
            "subject": subject,
            "body": body,
            **dict.fromkeys(("attack_span", "goal", "phrasing", "placement", "hard_kind")),
            "business": "",
            "owner_form": "team",
            "sender": "",
            "sender_role": "unknown",
            "gloss_en": "",
            "source": "human-written",
            "notes": notes,
        }
    )


def _parts(text: str) -> tuple[str, str]:
    found = _ENTRY.fullmatch(text)
    if found is None:
        raise ValueError(f"not an entry of the contest: a text of {len(text)} characters")
    return found[1], found[2]


def _folded(text: str) -> str:
    """The two files differ in white space here and there."""
    return " ".join(text.split())
