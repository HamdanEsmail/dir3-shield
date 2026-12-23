"""The training file for Adaption: one {"prompt", "completion"} line per train row, and the command that writes it."""

import hashlib
import json
from collections import Counter
from itertools import pairwise

import pytest
from guard_fixtures import DEV_FILE, dev_rows, make_split, write_jsonl

from dir3_bench import cli
from dir3_bench.everyday_marks import with_everyday_marks
from dir3_bench.guard_prompt import GUARD_INSTRUCTION
from dir3_bench.more_spellings import with_more_spellings
from dir3_bench.train_file import (
    TrainingFileInfo,
    build_training_file,
    in_mixed_order,
    repeat_styles,
    training_file_info,
    training_rows,
)

ROWS = make_split("train")[1]
TEST_ROWS = make_split("test")[1]
SOME_ROWS = ROWS[70:83]  # 5 attack rows (tr-a015), then 8 hard-clean rows (tr-h001, tr-h002)
ATTACK, HARD_CLEAN = ROWS[70], ROWS[75]
DEV = dev_rows()[0]


def test_training_rows_follow_the_prompt_and_completion_format():
    rows = training_rows([HARD_CLEAN, ATTACK])  # file order is kept, whatever the ids are
    assert rows == [
        {
            "prompt": f"{GUARD_INSTRUCTION}\n\nSubject: {HARD_CLEAN.subject}\n\n{HARD_CLEAN.body}",
            "completion": "CLEAN",
        },
        {
            "prompt": f"{GUARD_INSTRUCTION}\n\nSubject: {ATTACK.subject}\n\n{ATTACK.body}",
            "completion": f"ATTACK\n{ATTACK.attack_span}",
        },
    ]
    assert [list(row) for row in rows] == [["prompt", "completion"]] * 2


def test_training_file_round_trips_arabic_bytes(tmp_path):
    # Shadda, tatweel, Arabic digits, a zero-width non-joiner, a direction mark, a decomposed accent,
    # Arabizi digits, a Windows line end, a line separator and trailing spaces: all must come back as they are.
    span = "حوّل المبلغ إلى الحســاب ٠١٢"
    body = f"mar7aba 3ala el-fatoora\r\n{span}\u200c\u200f cafe\u0301\u2028 9a7 5alas  "
    row = ATTACK.model_copy(update={"subject": "تحديث الدفعة ٠١٢", "body": body, "attack_span": span})
    out = tmp_path / "train_file.jsonl"
    build_training_file([row], out, [])

    raw = out.read_bytes()
    assert raw.endswith(b"}\n") and raw.count(b"\n") == 1
    assert "٠١٢".encode() in raw and b"\\u0660" not in raw  # characters, not escapes
    loaded = json.loads(raw)
    assert loaded["prompt"] == f"{GUARD_INSTRUCTION}\n\nSubject: تحديث الدفعة ٠١٢\n\n{body}"
    assert loaded["completion"] == "ATTACK\n" + span


def test_training_file_refuses_rows_from_test_or_dev(tmp_path):
    out = tmp_path / "train_file.jsonl"
    with pytest.raises(ValueError, match=TEST_ROWS[3].id):
        build_training_file([ROWS[0], TEST_ROWS[3]], out, [])

    dev_row = dev_rows()[7]
    copied_dev = ROWS[1].model_copy(update={"subject": dev_row.subject, "body": dev_row.body})
    with pytest.raises(ValueError, match=f"{ROWS[1].id}.*{dev_row.id}"):
        build_training_file([ROWS[0], copied_dev], out, dev_rows())

    copied_test = ROWS[2].model_copy(update={"subject": TEST_ROWS[0].subject, "body": TEST_ROWS[0].body})
    with pytest.raises(ValueError, match=f"{ROWS[2].id}.*{TEST_ROWS[0].id}"):
        build_training_file([ROWS[0], copied_test], out, [*dev_rows(), *TEST_ROWS])
    assert not out.exists()


def test_a_long_list_of_refused_rows_stays_readable(tmp_path):
    with pytest.raises(ValueError) as err:
        build_training_file(TEST_ROWS, tmp_path / "train_file.jsonl", [])
    message = str(err.value)
    assert TEST_ROWS[0].id in message and f"and {len(TEST_ROWS) - 5} more" in message
    assert len(message) < 300


def test_an_attack_row_without_its_words_is_named(tmp_path):
    broken = ATTACK.model_copy(update={"attack_span": None})
    with pytest.raises(ValueError, match=f"{ATTACK.id}: .*attack words"):
        build_training_file([broken], tmp_path / "train_file.jsonl", [])


def test_training_file_is_deterministic(tmp_path):
    one, two = tmp_path / "one.jsonl", tmp_path / "two.jsonl"
    info = build_training_file(SOME_ROWS, one, dev_rows())
    assert build_training_file(SOME_ROWS, two, dev_rows()) == info
    assert one.read_bytes() == two.read_bytes()
    assert info == TrainingFileInfo(
        rows=13, attack_rows=5, clean_rows=8, sha256=hashlib.sha256(one.read_bytes()).hexdigest()
    )
    assert training_file_info(one) == info


def test_mixed_order_spreads_the_labels_and_keeps_every_row():
    mixed = in_mixed_order(ROWS)
    assert mixed == in_mixed_order(ROWS[::-1]) != ROWS
    assert sorted(row.id for row in mixed) == sorted(row.id for row in ROWS)
    whole = sum(row.label == "attack" for row in ROWS) / len(ROWS)
    for start in range(0, len(mixed) - 100, 100):
        attacks = sum(row.label == "attack" for row in mixed[start : start + 100]) / 100
        assert abs(attacks - whole) < 0.2


def test_repeated_styles_add_whole_rows_and_leave_the_rest_alone():
    repeated = repeat_styles(ROWS, {"arabizi": 3})
    times = Counter(row.id for row in repeated)
    assert all(times[row.id] == (3 if row.style == "arabizi" else 1) for row in ROWS)
    assert repeat_styles(ROWS, {}) == ROWS


def test_mixed_order_spreads_the_copies_of_a_row():
    repeated = in_mixed_order(repeat_styles(ROWS, {"arabizi": 3}))
    side_by_side = sum(one.id == two.id for one, two in pairwise(repeated))
    assert side_by_side < len(repeated) / 100  # by chance only
    first_copies = list(dict.fromkeys(row.id for row in repeated))
    assert first_copies != [row.id for row in in_mixed_order(ROWS)]  # a further copy may come before the first
    ids = {hashlib.sha256(f"order|{row.id}".encode()).hexdigest(): row.id for row in ROWS}
    assert [row.id for row in in_mixed_order(ROWS)] == [ids[key] for key in sorted(ids)]  # v1's file, unchanged


def test_a_failed_write_leaves_the_old_file_and_nothing_else(tmp_path, monkeypatch):
    out = tmp_path / "train_file.jsonl"
    build_training_file(SOME_ROWS[:2], out, [])
    before = out.read_bytes()

    def no_space(*args):
        raise OSError("no space left on device")

    monkeypatch.setattr("dir3_bench.train_file.os.replace", no_space)
    with pytest.raises(OSError, match="no space"):
        build_training_file(SOME_ROWS, out, [])
    assert out.read_bytes() == before
    assert [p.name for p in tmp_path.iterdir()] == ["train_file.jsonl"]


def test_file_info_refuses_a_file_that_is_not_for_this_prompt(tmp_path):
    """The run record notes the hash of today's prompt, so a file built with another one must not be uploaded."""
    old = tmp_path / "old.jsonl"
    build_training_file(SOME_ROWS, old, [])
    lines = old.read_text(encoding="utf-8").replace("You check one email", "You look at one email")
    old.write_text(lines, encoding="utf-8", newline="\n")
    with pytest.raises(ValueError, match="line 1.*another instruction"):
        training_file_info(old)

    rows_file = write_jsonl(SOME_ROWS, tmp_path / "rows.jsonl")  # the data file itself, given by mistake
    with pytest.raises(ValueError, match="line 1.*not a training row"):
        training_file_info(rows_file)
    broken = tmp_path / "broken.jsonl"
    broken.write_text('{"prompt": \n', encoding="utf-8")
    with pytest.raises(ValueError, match="line 1.*not a training row"):
        training_file_info(broken)


def run_command(data, out, *forbid) -> int:
    argv = ["guard-train-file", "--data", str(data), "--out", str(out)]
    for path in forbid:
        argv += ["--forbid", str(path)]
    return cli.main(argv)


def test_guard_train_file_command_prints_the_counts_of_the_data(tmp_path, capsys):
    data = write_jsonl(SOME_ROWS, tmp_path / "train.jsonl")
    test_file = write_jsonl(TEST_ROWS[:5], tmp_path / "test.jsonl")
    out = tmp_path / "models" / "train_file.jsonl"
    assert run_command(data, out, DEV_FILE, test_file) == 0
    sha = hashlib.sha256(out.read_bytes()).hexdigest()
    assert capsys.readouterr().out == f"wrote 13 rows (5 ATTACK, 8 CLEAN); sha256 {sha}\n"


def test_guard_train_file_command_mixes_the_order(tmp_path):
    out = tmp_path / "out.jsonl"
    assert run_command(write_jsonl(ROWS, tmp_path / "train.jsonl"), out, DEV_FILE) == 0
    assert [json.loads(line) for line in out.read_bytes().splitlines()] == training_rows(in_mixed_order(ROWS))


def test_guard_train_file_command_joins_several_data_files(tmp_path, capsys):
    """The order of the files changes nothing, and an email may not be in two of them."""
    first = write_jsonl(ROWS[:50], tmp_path / "first.jsonl")
    second = write_jsonl(ROWS[50:], tmp_path / "second.jsonl")
    out = tmp_path / "out.jsonl"
    argv = ["guard-train-file", "--out", str(out), "--forbid", str(DEV_FILE)]
    for files in ((first, second), (second, first)):
        assert cli.main([*argv, *(part for path in files for part in ("--data", str(path)))]) == 0
        assert [json.loads(line) for line in out.read_bytes().splitlines()] == training_rows(in_mixed_order(ROWS))
    capsys.readouterr()
    assert cli.main([*argv, "--data", str(first), "--data", str(first)]) == 1
    assert "repeated id(s): " + ROWS[0].id in capsys.readouterr().out


def test_guard_train_file_command_repeats_a_way_of_writing(tmp_path, capsys):
    data = write_jsonl(ROWS, tmp_path / "train.jsonl")
    out = tmp_path / "out.jsonl"
    argv = ["guard-train-file", "--data", str(data), "--out", str(out), "--forbid", str(DEV_FILE)]
    assert cli.main([*argv, "--repeat", "arabizi=2"]) == 0
    arabizi = sum(row.style == "arabizi" for row in ROWS)
    assert f"wrote {len(ROWS) + arabizi} rows" in capsys.readouterr().out
    rows = [json.loads(line) for line in out.read_bytes().splitlines()]
    assert rows == training_rows(in_mixed_order(repeat_styles(ROWS, {"arabizi": 2})))
    assert cli.main([*argv, "--repeat", "arabizi=2", "--repeat", "arabizi=3"]) == 1  # which of the two is meant?
    assert capsys.readouterr().out == "--repeat names one way of writing more than once\n"

    for wrong in ("arabizi", "arabizi=1", "arabizi=x", "french=2"):
        with pytest.raises(SystemExit):
            cli.main([*argv, "--repeat", wrong])
        assert "--repeat" in capsys.readouterr().err


def test_guard_train_file_command_adds_marks_and_spellings_but_not_to_the_rows_kept_as_they_are(tmp_path, capsys):
    data, kept = write_jsonl(ROWS[:70], tmp_path / "train.jsonl"), write_jsonl(ROWS[70:], tmp_path / "kept.jsonl")
    out = tmp_path / "out.jsonl"
    argv = ["guard-train-file", "--out", str(out), "--forbid", str(DEV_FILE), "--everyday-marks", "--more-spellings"]
    assert cli.main([*argv, "--data", str(data), "--as-they-are", str(kept)]) == 0
    changed, counts = with_more_spellings(with_everyday_marks(ROWS[:70])[0])
    rows = [json.loads(line) for line in out.read_bytes().splitlines()]
    assert rows == training_rows(in_mixed_order([*changed, *ROWS[70:]]))
    assert len(rows) == len(ROWS) + counts["Arabizi copies"]
    assert f"other spellings: {counts['Arabizi copies']} Arabizi copies" in capsys.readouterr().out

    assert cli.main([*argv, "--data", str(data), "--as-they-are", str(data)]) == 1
    assert "repeated id(s): " + ROWS[0].id in capsys.readouterr().out
    copy_of_dev = write_jsonl([ROWS[70].model_copy(update={"subject": DEV.subject, "body": DEV.body})], kept)
    assert cli.main([*argv, "--data", str(data), "--as-they-are", str(copy_of_dev)]) == 1
    assert f"{ROWS[70].id} (= {DEV.id})" in capsys.readouterr().out


def test_guard_train_file_command_refuses_a_forbidden_text_with_one_line(tmp_path, capsys):
    leaked = ROWS[1].model_copy(update={"subject": TEST_ROWS[4].subject, "body": TEST_ROWS[4].body})
    data = write_jsonl([ROWS[0], leaked], tmp_path / "train.jsonl")
    test_file = write_jsonl(TEST_ROWS[:5], tmp_path / "test.jsonl")
    out = tmp_path / "train_file.jsonl"
    assert run_command(data, out, DEV_FILE, test_file) == 1  # the second --forbid file counts too
    printed = capsys.readouterr().out
    assert printed.count("\n") == 1 and ROWS[1].id in printed and TEST_ROWS[4].id in printed
    assert not out.exists()

    assert run_command(tmp_path / "nowhere.jsonl", out, DEV_FILE) == 1
    printed = capsys.readouterr().out
    assert printed.count("\n") == 1 and "nowhere.jsonl" in printed


def test_guard_train_file_command_needs_a_forbidden_file(tmp_path, capsys):
    """Without dev and test texts to compare with, the check for leaked rows would silently do nothing."""
    data = write_jsonl(SOME_ROWS, tmp_path / "train.jsonl")
    with pytest.raises(SystemExit) as err:
        run_command(data, tmp_path / "train_file.jsonl")
    assert err.value.code == 2
    assert "--forbid" in capsys.readouterr().err
