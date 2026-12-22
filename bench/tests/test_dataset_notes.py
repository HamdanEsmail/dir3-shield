"""The notes on a data file: found by its name, refused when the file has changed since."""

import json

import pytest

from dir3_bench.dataset_notes import StaleNotes, notes_for
from dir3_bench.paths import bench_dir
from dir3_bench.probe import file_sha256

DATA, OTHER = "data/guard/test_v1.jsonl", "data/guard/train_v1.jsonl"


def write_notes(folder, name: str = "test_v1.json", **changes) -> None:
    given = {"data_file": DATA, "data_sha256": "a" * 64, "statements": ["All emails are invented."]}
    (folder / name).write_text(json.dumps(given | changes), encoding="utf-8")


def test_notes_are_found_by_file_and_hash(tmp_path):
    write_notes(tmp_path, "another.json", data_file=OTHER, statements=["Other emails."])
    write_notes(tmp_path)
    notes = notes_for(tmp_path, DATA, "a" * 64)
    assert (notes.data_file, notes.statements) == (DATA, ["All emails are invented."])
    with pytest.raises(FileNotFoundError, match="no notes on data/guard/dev.jsonl"):
        notes_for(tmp_path, "data/guard/dev.jsonl", "a" * 64)


def test_stale_notes_are_refused(tmp_path):
    write_notes(tmp_path)
    with pytest.raises(StaleNotes, match=DATA):
        notes_for(tmp_path, DATA, "b" * 64)
    write_notes(tmp_path, "test_v1_new.json", data_sha256="b" * 64, statements=["Written again."])
    assert notes_for(tmp_path, DATA, "b" * 64).statements == ["Written again."]


def test_notes_with_banned_words_are_refused(tmp_path):
    write_notes(tmp_path, statements=["All emails are invented.", "The First set of its kind."])
    with pytest.raises(ValueError, match='"first"'):
        notes_for(tmp_path, DATA, "a" * 64)


@pytest.mark.parametrize("changes", [{"statements": ["x" * 401]}, {"author": "someone"}, {"statements": "one text"}])
def test_notes_of_another_shape_are_refused_with_the_file_s_name(tmp_path, changes):
    write_notes(tmp_path, **changes)
    with pytest.raises(ValueError, match="test_v1.json"):
        notes_for(tmp_path, DATA, "a" * 64)


@pytest.mark.parametrize("data_file", [DATA, OTHER])
def test_committed_notes_are_found(data_file):
    notes = notes_for(bench_dir() / "data" / "notes", data_file, file_sha256(bench_dir() / data_file))
    assert notes.statements
