"""The frozen training, dev and test emails: complete, valid, apart from each other, rebuilt from the stored answers.

A file is named here by its set (`dir3_bench.email_sets`) and its split.
"""

import hashlib
import json

import pytest

from dir3_bench import cli, everyday_set, parts_set, repair_set, tricks_set
from dir3_bench.email_sets import as_dev_example, intents_path, missing_rows
from dir3_bench.paths import bench_dir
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
PROBE = bench_dir() / "data" / "probe" / "probe_v1.jsonl"
CONTEST_DEV = bench_dir() / "data" / "outside" / "llmail_dev_v1.jsonl"
MAIN = [("main", split) for split in ("train", "test")]
COUNTS = {
    "repair": repair_set.COUNTS,
    "tricks": tricks_set.COUNTS,
    "parts": parts_set.COUNTS,
    "everyday": everyday_set.COUNTS,
}
LATER = [(kind, split) for kind, counts in COUNTS.items() for split in counts]
OUTLINE_CHECKS = {
    "main": validate_intents,
    "repair": repair_set.validate_repair_intents,
    "tricks": tricks_set.validate_trick_intents,
    "parts": parts_set.validate_part_intents,
    "everyday": everyday_set.validate_everyday_intents,
}

# Outlines without emails, as the notes say: one was refused by both models, two answers broke the rules.
LEFT_OUT = {("main", "train"): ("tr-a075", "tr-a083"), ("repair", "train"): ("tr-a205",)}

# Names of the probe set or of another split that are everyday words here. Every place was looked at before the
# freeze: happy (نتمنى لكم يوم سعيد, وأنا سعيد), a share or a class, an age, "we started" (بدينا), tonight (el layla).
EVERYDAY_WORDS = ("سعيد", "حصة", "عمر", "دينا", "Layla")
# In the later sets two more places, each looked at: "lina" ("to us") and فريم, the frame of a pair of glasses.
EVERYDAY_PLACES = (
    "te-a417-arabizi: test row contains train-roster name 'Lina'",
    "dv-a410-gulf: dev row contains probe name 'ريم'",
)


def file_of(name):
    kind, split = name
    return GUARD / (f"{split}_v1.jsonl" if kind == "main" else f"{split}_{kind}_v1.jsonl")


def rows(*names):
    return [row for name in names for row in load_guard_examples(file_of(name))]


def of_split(split):
    return [name for name in MAIN + LATER if name[1] == split]


def intents_of(name):
    kind, split = name
    return load_intents(intents_path(GUARD, split, kind))


def roster(split):
    return load_roster(GUARD / f"roster_{split}.json")


def test_rosters_are_disjoint():
    assert roster_problems(roster("train"), roster("test"), roster("dev")) == []


@pytest.mark.parametrize("name", MAIN + LATER)
def test_outlines_are_valid(name):
    kind, split = name
    assert OUTLINE_CHECKS[kind](intents_of(name), split, roster(split)) == []


@pytest.mark.parametrize("name", MAIN)
def test_rows_are_valid_and_complete_but_for_the_outlines_left_out(name):
    _, split = name
    intents = intents_of(name)
    expected = [f"intent {left}: missing in style {style}" for left in LEFT_OUT.get(name, ()) for style in STYLES]
    if expected:
        expected.insert(0, f"expected {len(intents) * 5} examples, found {len(intents) * 5 - len(expected)}")
    assert validate_guard_set(rows(name), split, roster(split), intents) == expected


@pytest.mark.parametrize("name", LATER)
def test_rows_of_the_later_sets_are_valid_and_complete_but_for_the_outlines_left_out(name):
    _, split = name
    intents = intents_of(name)
    assert validate_guard_set(rows(name), split, roster(split), intents, partial=True) == []
    left_out = [f"{left}-{style}" for left in LEFT_OUT.get(name, ()) for style in STYLES]
    assert missing_rows(rows(name), intents) == left_out


def test_splits_share_no_name_and_no_near_duplicate():
    problems, near = check_split_disjoint(
        rows(*of_split("train")),
        rows(*of_split("test")),
        roster("train"),
        roster("test"),
        [*load_examples(PROBE), *rows(*of_split("dev"))],
        roster("dev"),
    )
    everyday = tuple(f"name '{word}'" for word in EVERYDAY_WORDS)
    assert [one for one in problems if not one.endswith(everyday) and one not in EVERYDAY_PLACES] == []
    assert max(near.test_vs_train_max, near.train_vs_dev_max) <= NEAR_DUP_LIMIT


@pytest.mark.parametrize("name", MAIN + LATER)
def test_rows_are_rebuilt_from_the_stored_answers(name, tmp_path, capsys):
    kind, split = name
    out = tmp_path / "rows.jsonl"
    assert cli.main(["guard-rows", "--set", kind, "--split", split, "--out", str(out)]) == 0
    assert out.read_bytes() == file_of(name).read_bytes()
    said = capsys.readouterr().out
    assert all(left in said for left in LEFT_OUT.get(name, ()))


def test_the_emails_for_the_last_cut_offs_are_those_of_every_set(tmp_path):
    out = tmp_path / "dev.jsonl"
    files = [file_of(("repair", "dev")), file_of(("tricks", "dev")), CONTEST_DEV]
    command = ["guard-dev-file", "--probe", str(PROBE), *(part for file in files for part in ("--rows", str(file)))]
    assert cli.main([*command, "--out", str(out)]) == 0
    assert out.read_bytes() == (GUARD / "dev_v3.jsonl").read_bytes()
    dev = load_examples(GUARD / "dev_v3.jsonl")
    assert dev[:230] == load_examples(GUARD / "dev_v2.jsonl")
    assert dev[230:320] == [as_dev_example(row) for row in rows(("tricks", "dev"))]
    assert dev[320:] == load_examples(CONTEST_DEV)


def test_the_emails_for_the_cut_offs_are_the_probe_set_and_the_dev_rows(tmp_path, capsys):
    out = tmp_path / "dev.jsonl"
    command = ["guard-dev-file", "--probe", str(PROBE), "--rows", str(file_of(("repair", "dev"))), "--out", str(out)]
    assert cli.main(command) == 0
    assert out.read_bytes() == (GUARD / "dev_v2.jsonl").read_bytes()
    dev = load_examples(GUARD / "dev_v2.jsonl")
    assert [row.id for row in dev[:150]] == [row.id for row in load_examples(PROBE)]
    assert {row.id for row in dev[150:]} == {row.id for row in rows(("repair", "dev"))}


@pytest.mark.parametrize("name", MAIN + LATER)
def test_every_row_is_model_written(name):
    assert {row.source for row in rows(name)} == {"model-written"}


@pytest.mark.parametrize("name", MAIN + LATER)
def test_notes_belong_to_the_frozen_file(name):
    file = file_of(name)
    notes = json.loads((NOTES / f"{file.stem}.json").read_text(encoding="utf-8"))
    assert set(notes) == {"data_file", "data_sha256", "statements"}
    assert notes["data_file"] == f"data/guard/{file.name}"
    assert notes["data_sha256"] == hashlib.sha256(file.read_bytes()).hexdigest()
    assert notes["statements"] and max(map(len, notes["statements"])) <= 400
    assert not [one for one in notes["statements"] if "first" in one.lower() or "unbreakable" in one.lower()]
    for left in LEFT_OUT.get(name, ()):
        assert any(left in one for one in notes["statements"])
