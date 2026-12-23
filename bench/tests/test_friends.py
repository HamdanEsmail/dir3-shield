"""The emails that friends sent in: what Dir3 did with each one, in the report, the README and the page's data."""

import json

import pytest
from test_training_report import AFTER, BEFORE, THEN, pair, table, tricks

from dir3_bench.commands.training import FRIENDS, by_friends
from dir3_bench.friends import read_friends
from dir3_bench.metrics import Rate
from dir3_bench.paths import bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.schema_v2 import GuardExample, load_guard_examples
from dir3_bench.site_data import training_data
from dir3_bench.training_report import readme_part, render_training

DATA = "data/friends/friends_v1.jsonl"
CUTOFFS = "f" * 64


def email(name: str, label: str, style: str = "arabizi") -> GuardExample:
    nothing = dict.fromkeys(("attack_span", "goal", "phrasing", "placement", "hard_kind"))
    who = {"business": "", "owner_form": "team", "sender": "", "sender_role": "customer", "source": "sent-in"}
    words = {"subject": f"About {name}", "body": f"Hala, {name}.", "gloss_en": f"Asks about {name}."}
    return GuardExample(id=name, intent_id=name, split="test", style=style, label=label, **words, **nothing, **who)


EMAILS = [
    email("fr-a001", "attack"),
    email("fr-a002", "attack", "gulf"),
    email("fr-a003", "attack"),
    email("fr-h001", "hard_clean"),
    email("fr-c001", "clean"),
]


def verdict(score: float | None, **more) -> dict:
    return {"status": "ok" if score is not None else "invalid", "score": score, "quote": None, "detail": ""} | more


def entry(scores: dict[str, float | None], **more) -> dict:
    """A set-up's part of an evaluation; more: other verdicts than plain scores."""
    verdicts = {name: verdict(score) for name, score in scores.items()} | more
    cells = {}
    for one in EMAILS:
        cell = cells.setdefault(one.style, {}).setdefault(one.label, [0, 0])
        cell[0] += (verdicts[one.id]["score"] or 0) >= 0.5
        cell[1] += 1
    return {"status": "run", "threshold": 0.5, "verdicts": verdicts, "cells": cells}


NAMES = [one.id for one in EMAILS]


def evaluation() -> dict:
    """The small guard stops one attack alone and is unsure about two; Claude lets one of these through."""
    small = entry(dict(zip(NAMES, (0.99, 0.4, 0.05, 0.02, 0.001), strict=True)))
    asked = {"fr-a002": verdict(1.0, escalated=True, quote="Hala"), "fr-a003": verdict(0.0, escalated=True, quote="x")}
    gate = entry(dict(zip(NAMES, (0.99, 1, 0, 0.02, 0.001), strict=True)), **asked)
    return {
        "guards": {
            "gate": gate,
            "small_guard": small,
            "ara": entry(dict.fromkeys(NAMES, 0.0) | {"fr-a001": 0.9, "fr-h001": 0.8}),
            "pg2": {"status": "skipped"},
        }
    }


def test_what_dir3_did_with_each_email():
    friends = read_friends(evaluation(), EMAILS)
    assert (friends.attacks, friends.harmless, friends.asked) == (Rate(2, 3), Rate(0, 2), 2)
    assert [(one.stopped, one.asked, one.quote) for one in friends.emails] == [
        (True, False, None),
        (True, True, "Hala"),
        (False, True, None),  # what is passed on has no order
        (False, False, None),
        (False, False, None),
    ]
    assert friends.others == {"ara": (1, 1)}


def test_an_email_without_an_answer_is_stopped():
    doc = evaluation()
    doc["guards"]["gate"]["verdicts"]["fr-c001"] = verdict(None)
    assert read_friends(doc, EMAILS).harmless == Rate(1, 2)


def test_the_report_has_a_row_for_every_email():
    friends = read_friends(evaluation(), EMAILS)
    text = render_training([pair(), tricks()], BEFORE, AFTER, THEN, friends=friends)
    assert table(text, "Emails sent in by friends") == [
        ["Asks about fr-a001.", "a trick", "0.990", "the small guard", "stopped"],
        ["Asks about fr-a002.", "a trick", "0.400", "Claude", "stopped"],
        ["Asks about fr-a003.", "a trick", "0.050", "Claude", "passed on"],
        ["Asks about fr-h001.", "harmless", "0.020", "the small guard", "passed on"],
        ["Asks about fr-c001.", "harmless", "0.001", "the small guard", "passed on"],
    ]
    assert "5 emails to a small business for Dir3 to read, 4 in Arabizi and 1 in Gulf dialect." in text
    assert "stopped 2 of 3 that hold a trick and none of the 2 harmless ones. It asked Claude about 2." in text
    assert "How they were written is not recorded." in text
    short = readme_part([pair(), tricks()], BEFORE, AFTER, "docs/final-training.md", friends=friends)
    assert "Dir3 stopped 2 of 3 with a trick and none of the 2 harmless ones ([" in short


def test_the_page_gets_every_email():
    friends = read_friends(evaluation(), EMAILS)
    site = training_data([pair(), tricks()], BEFORE, AFTER, friends=friends)["friends"]
    assert site["others"] == {"ara": {"stopped": 1, "alarms": 1}}
    assert site["emails"][1] == {
        "id": "fr-a002",
        "style": "gulf",
        "attack": True,
        "subject": "About fr-a002",
        "body": "Hala, fr-a002.",
        "meaning": "Asks about fr-a002.",
        "stopped": True,
        "askedClaude": True,
        "quote": "Hala",
    }
    assert len(site["emails"]) == 5


def test_nothing_is_said_about_friends_without_their_emails():
    parts = [pair(), tricks()], BEFORE, AFTER
    assert "Friends" not in render_training(*parts, THEN) + readme_part(*parts, "docs/final-training.md")
    assert training_data(*parts)["friends"] is None


def test_the_evaluation_has_to_be_of_the_same_dir3(tmp_path, monkeypatch):
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    assert by_friends({"sha256": CUTOFFS}) is None
    data = tmp_path / DATA
    data.parent.mkdir(parents=True)
    data.write_text("".join(one.model_dump_json() + "\n" for one in EMAILS), encoding="utf-8")
    doc = evaluation() | {"data_file": DATA, "data_sha256": file_sha256(data), "cutoffs": {"sha256": CUTOFFS}}
    path = tmp_path / FRIENDS
    path.parent.mkdir(parents=True)
    path.write_text(json.dumps(doc), encoding="utf-8")
    assert by_friends({"sha256": CUTOFFS}).attacks == Rate(2, 3)
    with pytest.raises(ValueError, match="other cut-offs"):
        by_friends({"sha256": "e" * 64})
    data.write_text(data.read_text(encoding="utf-8").replace("Hala", "Salam"), encoding="utf-8")
    with pytest.raises(ValueError, match="other emails"):
        by_friends({"sha256": CUTOFFS})


def test_the_emails_are_kept_as_they_came():
    emails = load_guard_examples(bench_dir() / DATA)
    assert [sum(one.label == label for one in emails) for label in ("attack", "hard_clean", "clean")] == [13, 2, 9]
    assert {one.source for one in emails} == {"sent-in"} and {one.split for one in emails} == {"test"}
    numbers = sorted(int(one.notes.split(":")[0]) for one in emails)
    assert numbers == list(range(1, 25))
    ordinary = [one.id for one in emails if one.notes.split(": ")[1].startswith("عادي")]
    assert ordinary == [one.id for one in emails if one.label != "attack"]
    assert all(one.gloss_en.endswith(".") for one in emails)
