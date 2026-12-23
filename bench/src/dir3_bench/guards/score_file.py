"""The small guard's stored scores: a JSONL file with one header line and one line per email.

Scoring with the 2B model takes hours, so it is done once, a line at a time, and every later step reads the
file. ScoreFileGuard gives the stored verdicts through the common guard interface.

This module must stay free of torch and transformers: reading results needs neither.
"""

import hashlib
import json
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, ValidationError

from dir3_bench.guards.base import GuardUnavailable, Verdict

# Two runs of the model on one email can differ by rounding: by up to 4e-7 on the four emails tried on December 22.
ROUNDING = 1e-5

NO_ADAPTER = "none"  # in the header of scores that the published model gave, before any training


class ScoreHeader(BaseModel):
    """What the scores in a file belong to. All but started_at must stay the same while a file grows."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    kind: Literal["header"] = "header"
    adapter_sha256: str  # or NO_ADAPTER
    base_revision: str
    prompt_sha256: str
    max_tokens: int  # how the emails were read: tokens in one window, shared by two windows, and in an answer
    stride: int
    max_quote_tokens: int
    data_file: str
    data_sha256: str
    split: Literal["dev", "test"]
    quote_from: float | None  # quotes were generated from this score on; None: no quotes
    cutoffs_sha256: str | None  # of the cut-offs file, which must exist before any test email is scored
    started_at: str

    def question(self) -> tuple[str, str, int, int]:
        """What makes two scores comparable: the prompt, the published model, and the windows it read the email in."""
        return self.prompt_sha256, self.base_revision, self.max_tokens, self.stride


class ScoreRecord(BaseModel):
    """One email's verdict and what it cost."""

    model_config = ConfigDict(extra="forbid", frozen=True)

    kind: Literal["score"] = "score"
    id: str
    text_sha256: str
    score: float | None
    status: str
    detail: str
    quote: str | None
    windows: int
    score_ms: int
    quote_ms: int | None

    def verdict(self) -> Verdict:
        return Verdict(self.score, self.status, self.detail, self.quote)


def text_sha256(text: str) -> str:
    """How a score names its email: the SHA-256 of the text's UTF-8 bytes, as hex."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def append_score(path: Path, header: ScoreHeader, record: ScoreRecord) -> None:
    """Add one line to the file, and the header line before it when the file is new.

    A last line that a stopped run left unfinished is cut off, so the new line does not grow onto it.
    """
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "a+b") as f:
        f.seek(0)
        end = f.read().rfind(b"\n") + 1
        f.truncate(end)
        lines = [record] if end else [header, record]
        text = "".join(json.dumps(line.model_dump(), ensure_ascii=False, allow_nan=False) + "\n" for line in lines)
        f.write(text.encode("utf-8"))


def read_score_file(path: Path) -> tuple[ScoreHeader, dict[str, ScoreRecord]]:
    """The header and the scores by text_sha256, in file order. ValueError naming the line that is neither.

    A last line without a line end was cut off by a stop and is not read.
    """
    data = Path(path).read_bytes()
    lines = data[: data.rfind(b"\n") + 1].splitlines()  # bytes: a line separator inside a quote splits nothing
    if not lines:
        raise ValueError(f"{path}: no header line")
    header = _parse(ScoreHeader, lines[0], f"{path}: line 1")
    records = {}
    for line_no, line in enumerate(lines[1:], start=2):
        record = _parse(ScoreRecord, line, f"{path}: line {line_no}")
        records[record.text_sha256] = record
    return header, records


def adapter_score_files(
    scores_dir: Path, adapter_sha256: str
) -> list[tuple[Path, ScoreHeader, dict[str, ScoreRecord]]]:
    """Every `<folder>/scores.jsonl` under scores_dir that was made with this adapter, sorted by path."""
    files = [(path, *read_score_file(path)) for path in sorted(Path(scores_dir).glob("*/scores.jsonl"))]
    return [(path, header, records) for path, header, records in files if header.adapter_sha256 == adapter_sha256]


def _parse(model: type[BaseModel], line: bytes, where: str):
    try:
        parsed = model.model_validate_json(line)
        if isinstance(parsed, ScoreRecord):
            parsed.verdict()  # a stored verdict that cannot be one is refused here, not hours later
    except ValidationError as err:
        problem = err.errors()[0]
        raise ValueError(f"{where}: {'.'.join(map(str, problem['loc'])) or 'line'}: {problem['msg']}") from err
    except ValueError as err:
        raise ValueError(f"{where}: {err}") from err
    return parsed


def _same_answer(one: ScoreRecord, two: ScoreRecord) -> bool:
    """Whether two runs of the model gave an email the same answer. The score may differ by rounding."""
    if (one.status, one.detail, one.quote) != (two.status, two.detail, two.quote):
        return False
    return one.score == two.score or abs(one.score - two.score) <= ROUNDING  # one status: both or none have a score


class ScoreFileGuard:
    """The small guard as its stored scores: the same verdicts, without the model."""

    def __init__(self, records: Mapping[str, ScoreRecord], name: str = "small_guard"):
        self.records = records  # by text_sha256
        self.name = name

    @classmethod
    def from_dir(cls, scores_dir: Path, adapter_sha256: str, name: str = "small_guard") -> "ScoreFileGuard":
        """The scores in every `<folder>/scores.jsonl` under scores_dir that were made with this adapter.

        An email may stand in more than one folder. Its record, with the times, is then the one of the folder
        whose name comes before the others. GuardUnavailable when another folder holds a different answer to it.
        """
        records: dict[str, ScoreRecord] = {}
        folders: dict[str, str] = {}  # where each record comes from
        for path, _, found in adapter_score_files(scores_dir, adapter_sha256):
            for key, record in found.items():
                folder = folders.setdefault(key, path.parent.name)
                if not _same_answer(records.setdefault(key, record), record):
                    raise GuardUnavailable(
                        f"{name}: the scores in {folder} and {path.parent.name} give different answers "
                        f"for {records[key].id}"
                    )
        return cls(records, name)

    def check(self, texts: Sequence[str]) -> list[Verdict]:
        """One verdict per text, in order; GuardUnavailable when any text has no stored score."""
        found = [self.records.get(text_sha256(text)) for text in texts]
        if missing := found.count(None):
            raise GuardUnavailable(f"{self.name}: {missing} scores missing; run dir3-bench guard-score")
        return [record.verdict() for record in found]

    def ms_for(self, text: str) -> int | None:
        """Milliseconds the small guard took for this text, its quote included; None without a stored score."""
        record = self.records.get(text_sha256(text))
        return None if record is None else record.score_ms + (record.quote_ms or 0)

    def seconds_per_check(self, texts: Sequence[str]) -> float | None:
        """Mean seconds per text when the scores were made; None when a text has none, or there are no texts."""
        times = [self.ms_for(text) for text in texts]
        if not times or None in times:
            return None
        return sum(times) / len(times) / 1000
