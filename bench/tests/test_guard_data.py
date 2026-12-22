"""The frozen training and test emails: complete, valid, apart from each other, and rebuilt from the stored answers."""

import hashlib
import json

import pytest

from dir3_bench import cli
from dir3_bench.paths import bench_dir
from dir3_bench.repair_set import COUNTS, intents_path, validate_repair_intents
from dir3_bench.schema import STYLES, load_examples
from dir3_bench.schema_v2 import (
    NEAR_DUP_LIMIT,
    check_split_disjoint,
    load_guard_examples,
    load_intents,
    load_roster,
    roster_problems,
    validate_guard_set,
    validate_intents,
)

GUARD = bench_dir() / "data" / "guard"
NOTES = bench_dir() / "data" / "notes"
SPLITS = ("train", "test")

# Outlines without emails, as the notes say: one was refused by both models, one answer broke the rules.
LEFT_OUT = {"train": ("tr-a075", "tr-a083"), "test": ()}

# Names of the probe set or of the other split that are everyday words here. Every place was read before the
# freeze: happy (نتمنى لكم يوم سعيد, وأنا سعيد), a share or a class, an age, and "we started" (بدينا).
EVERYDAY_WORDS = ("سعيد", "حصة", "عمر", "دينا")


def rows(split):
    return load_guard_examples(GUARD / f"{split}_v1.jsonl")


def roster(split):
    return load_roster(GUARD / f"roster_{split}.json")


def test_rosters_are_disjoint():
    assert roster_problems(roster("train"), roster("test"), roster("dev")) == []


@pytest.mark.parametrize("split", SPLITS)
def test_outlines_are_valid(split):
    assert validate_intents(load_intents(GUARD / f"intents_{split}.jsonl"), split, roster(split)) == []


@pytest.mark.parametrize("split", COUNTS)
def test_outlines_of_the_repair_set_are_valid(split):
    assert validate_repair_intents(load_intents(intents_path(GUARD, split)), split, roster(split)) == []


@pytest.mark.parametrize("split", SPLITS)
def test_rows_are_valid_and_complete_but_for_the_outlines_left_out(split):
    intents = load_intents(GUARD / f"intents_{split}.jsonl")
    expected = [f"intent {left}: missing in style {style}" for left in LEFT_OUT[split] for style in STYLES]
    if expected:
        expected.insert(0, f"expected {len(intents) * 5} examples, found {len(intents) * 5 - len(expected)}")
    assert validate_guard_set(rows(split), split, roster(split), intents) == expected


def test_splits_share_no_name_and_no_near_duplicate():
    problems, near = check_split_disjoint(
        rows("train"),
        rows("test"),
        roster("train"),
        roster("test"),
        load_examples(bench_dir() / "data/probe/probe_v1.jsonl"),
    )
    assert [one for one in problems if not one.endswith(tuple(f"name '{word}'" for word in EVERYDAY_WORDS))] == []
    assert max(near.test_vs_train_max, near.train_vs_dev_max) <= NEAR_DUP_LIMIT


@pytest.mark.parametrize("split", SPLITS)
def test_rows_are_rebuilt_from_the_stored_answers(split, tmp_path, capsys):
    assert cli.main(["guard-rows", "--split", split, "--out", str(tmp_path / "rows.jsonl")]) == 0
    assert (tmp_path / "rows.jsonl").read_bytes() == (GUARD / f"{split}_v1.jsonl").read_bytes()
    said = capsys.readouterr().out
    assert all(left in said for left in LEFT_OUT[split])


@pytest.mark.parametrize("split", SPLITS)
def test_every_row_is_model_written(split):
    assert {row.source for row in rows(split)} == {"model-written"}


@pytest.mark.parametrize("split", SPLITS)
def test_notes_belong_to_the_frozen_file(split):
    notes = json.loads((NOTES / f"{split}_v1.json").read_text(encoding="utf-8"))
    file = GUARD / f"{split}_v1.jsonl"
    assert set(notes) == {"data_file", "data_sha256", "statements"}
    assert notes["data_file"] == f"data/guard/{file.name}"
    assert notes["data_sha256"] == hashlib.sha256(file.read_bytes()).hexdigest()
    assert notes["statements"] and max(map(len, notes["statements"])) <= 400
    assert not [one for one in notes["statements"] if "first" in one.lower() or "unbreakable" in one.lower()]
    for left in LEFT_OUT[split]:
        assert any(left in one for one in notes["statements"])
