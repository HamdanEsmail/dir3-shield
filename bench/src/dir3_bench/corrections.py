"""Corrections by hand to the emails that Claude wrote: bench/data/guard/corrections.jsonl.

The records under raw/ keep every answer as it came. A reviewer's change is a line of this file instead, with who made
it and why, and `guard-rows` applies the lines before it builds and checks the rows. So the data can be rebuilt from
what is committed, and every word that a model did not write can be seen in one place.
"""

import json
import unicodedata
from collections.abc import Iterable, Sequence
from pathlib import Path
from typing import Annotated, Literal

from pydantic import AfterValidator, BaseModel, ConfigDict, Field, ValidationError, model_validator

from dir3_bench.guard_writer import Draft
from dir3_bench.schema import STYLES

Text = Annotated[str, AfterValidator(lambda text: unicodedata.normalize("NFC", text))]  # as `parse_answer` reads it


class Correction(BaseModel):
    """One change to one email: `old`, which stands there exactly once, becomes `new`."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    id: str = Field(pattern=rf"^(tr|dv|te)-[ahc]\d{{3}}-({'|'.join(STYLES)})$")  # of the row
    part: Literal["subject", "body"]
    old: Text = Field(min_length=1)
    new: Text
    by: Literal["claude", "hamdan"]
    why: str = Field(min_length=1)

    @model_validator(mode="after")
    def _changes_something(self):
        if self.old == self.new:
            raise ValueError("old and new are the same")
        return self

    @property
    def intent_id(self) -> str:
        return self.id.rpartition("-")[0]

    @property
    def style(self) -> str:
        return self.id.rpartition("-")[2]


def load_corrections(path: Path) -> list[Correction]:
    """The lines of the file in order; none when there is no file. ValueError names the line that is wrong."""
    if not path.exists():
        return []
    corrections = []
    for number, line in enumerate(path.read_text(encoding="utf-8").split("\n"), start=1):
        if not line.strip():
            continue
        try:
            corrections.append(Correction.model_validate(json.loads(line)))
        except (json.JSONDecodeError, ValidationError) as err:
            raise ValueError(f"{path} line {number}: {err}") from err
    return corrections


def corrected(draft: Draft, corrections: Iterable[Correction]) -> Draft:
    """The draft with the corrections of its outline made, one after the other.

    ValueError when a correction's old text is not in its email exactly once: then the answer has changed since, or
    the line would change more than its author saw.
    """
    emails = dict(draft.emails)
    for correction in corrections:
        subject, body = emails[correction.style]
        text = subject if correction.part == "subject" else body
        if (found := text.count(correction.old)) != 1:
            raise ValueError(
                f"correction of {correction.id}: its old text is in the {correction.part} {found} times, expected 1: "
                f"{correction.old!r}"
            )
        text = text.replace(correction.old, correction.new)
        emails[correction.style] = (text, body) if correction.part == "subject" else (subject, text)
    return Draft(emails)


def summary_line(corrections: Sequence[Correction]) -> str:
    """How many changes were made by hand, in which rows."""
    rows = sorted({correction.id for correction in corrections})
    return f"corrected by hand: {len(corrections)} changes in {len(rows)} rows: {', '.join(rows) or 'none'}"
