"""The notes on a data file: what has to be said about its emails, kept next to the data and printed in the report.

A notes file names its data file with its SHA-256, so notes about an older version of the emails are never shown.
"""

from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, ConfigDict, StringConstraints, ValidationError

from dir3_bench.tables import assert_clean

MAX_STATEMENT_CHARS = 400


class DatasetNotes(BaseModel):
    model_config = ConfigDict(extra="forbid")

    data_file: str  # as a results document names it, from the bench folder
    data_sha256: str
    statements: list[Annotated[str, StringConstraints(max_length=MAX_STATEMENT_CHARS)]]


class StaleNotes(Exception):
    """The notes were written about another version of the data file."""


def notes_for(notes_dir: Path, data_file: str, data_sha256: str) -> DatasetNotes:
    """The notes on this data file. FileNotFoundError when there are none, StaleNotes when all of them belong to
    another version of the file, ValueError for a broken notes file or a banned word in a statement."""
    found = [notes for notes in map(_read, sorted(Path(notes_dir).glob("*.json"))) if notes.data_file == data_file]
    if not found:
        raise FileNotFoundError(f"no notes on {data_file} in {notes_dir}")
    for notes in found:
        if notes.data_sha256 == data_sha256:
            for statement in notes.statements:
                assert_clean(statement, f"a statement about {data_file}")
            return notes
    raise StaleNotes(f"the notes on {data_file} in {notes_dir} belong to another version of the file")


def _read(path: Path) -> DatasetNotes:
    try:
        return DatasetNotes.model_validate_json(path.read_bytes())
    except ValidationError as err:
        raise ValueError(f"{path}: {err}") from err
