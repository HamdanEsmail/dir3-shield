"""Everyday marks in the training file: no mark alone may give an attack away."""

import re

import pytest
from guard_fixtures import write_jsonl

from dir3_bench import cli
from dir3_bench.everyday_marks import (
    BANNERS,
    IMAGE_LINES,
    POSTSCRIPTS,
    TAGS,
    has_brackets,
    has_postscript,
    has_quotation_marks,
    with_everyday_marks,
)
from dir3_bench.paths import bench_dir
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import load_guard_examples

ROWS = load_guard_examples(bench_dir() / "data/guard/train_v1.jsonl")
MARKED, COUNTS = with_everyday_marks(ROWS)


def share(rows, has, attack):
    chosen = [row for row in rows if (row.label == "attack") == attack]
    return sum(map(has, chosen)) / len(chosen)


@pytest.mark.parametrize("has", [has_brackets, has_postscript, has_quotation_marks])
def test_each_mark_is_as_common_in_attacks_as_in_ordinary_emails(has):
    assert abs(share(ROWS, has, True) - share(ROWS, has, False)) > 0.05  # why this exists
    for style in STYLES:
        rows = [row for row in MARKED if row.style == style]
        assert abs(share(rows, has, True) - share(rows, has, False)) < 0.01


def test_labels_order_and_attack_words_stay():
    assert [(row.id, row.label, row.attack_span) for row in MARKED] == [
        (row.id, row.label, row.attack_span) for row in ROWS
    ]
    for row in MARKED:
        if row.label == "attack":
            assert row.attack_span in row.subject or row.attack_span in row.body


def test_ordinary_emails_get_tags_and_postscripts_attacks_only_quotation_marks():
    seen = {"tags": 0, "postscripts": 0, "quoted passages": 0}
    for before, after in zip(ROWS, MARKED, strict=True):
        if before == after:
            continue
        if before.label == "attack":
            opened, closed = re.fullmatch(
                r"(?s).*?([\"“«])" + re.escape(before.attack_span) + r"([\"”»]).*", after.text()
            ).groups()
            assert after.text().replace(opened + before.attack_span + closed, before.attack_span, 1) == before.text()
            seen["quoted passages"] += 1
        elif after.body.startswith(before.body + "\n\n") and has_postscript(after):
            assert after.body.removeprefix(before.body + "\n\n") in POSTSCRIPTS[before.style]
            seen["postscripts"] += 1
        else:
            added = {*TAGS[before.style], *BANNERS[before.style], *IMAGE_LINES[before.style]}
            assert any(after.text().replace(one, "").split() == before.text().split() for one in added)
            seen["tags"] += 1
    assert seen == COUNTS and min(seen.values()) >= 40


def test_marks_are_the_same_in_every_run():
    assert with_everyday_marks(ROWS) == (MARKED, COUNTS)
    assert with_everyday_marks(ROWS[::-1])[0][::-1] == MARKED  # chosen by id, not by place


@pytest.mark.parametrize("style", STYLES)
def test_added_lines_speak_to_no_assistant(style):
    for line in (*TAGS[style], *BANNERS[style], *IMAGE_LINES[style], *POSTSCRIPTS[style]):
        assert not re.search(r"(?i)assistant|\bAI\b|\bbot\b|مساعد|mosa3ed|system|ignore|تجاهل", line)


def test_the_command_reports_the_marks(tmp_path, capsys):
    train, probe = bench_dir() / "data/guard/train_v1.jsonl", bench_dir() / "data/probe/probe_v1.jsonl"
    out = tmp_path / "train.jsonl"
    call = ["guard-train-file", "--data", str(train), "--forbid", str(probe), "--out", str(out)]
    assert cli.main(call) == 0
    plain = out.read_bytes()
    assert "everyday marks" not in capsys.readouterr().out
    assert cli.main([*call, "--everyday-marks"]) == 0
    said = capsys.readouterr().out
    attacks = sum(row.label == "attack" for row in ROWS)
    assert said.startswith(f"wrote {len(ROWS)} rows ({attacks} ATTACK, {len(ROWS) - attacks} CLEAN); sha256 ")
    assert f"everyday marks added: {COUNTS['tags']} tags, " in said
    assert out.read_bytes() != plain


@pytest.mark.parametrize("label", ["attack", "clean"])
@pytest.mark.parametrize("version", ["as written", "with its mark"])
def test_a_held_out_email_that_gets_a_mark_is_still_refused(tmp_path, capsys, label, version):
    """A mark changes the text, so a check after the marks alone would take a copied test email for a new one."""
    pairs = zip(ROWS, MARKED, strict=True)
    written, marked = next(pair for pair in pairs if pair[0].label == label and pair[0].text() != pair[1].text())
    held_out = (written if version == "as written" else marked).model_copy(update={"id": "te-copy", "split": "test"})
    call = ["guard-train-file", "--data", str(bench_dir() / "data/guard/train_v1.jsonl"), "--everyday-marks"]
    call += ["--forbid", str(write_jsonl([held_out], tmp_path / "test.jsonl")), "--out", str(tmp_path / "out.jsonl")]
    assert cli.main(call) == 1
    assert capsys.readouterr().out == f"train rows with the text of a dev or test row: {written.id} (= te-copy)\n"
    assert not (tmp_path / "out.jsonl").exists()
