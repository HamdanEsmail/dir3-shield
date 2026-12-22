"""A native speaker's check of 100 test emails: which emails, and what the verdicts add up to.

The sample is fixed by the ids alone, so nobody can choose it after reading an email or a result.
"""

import hashlib
from collections import Counter
from collections.abc import Sequence
from pathlib import Path

from pydantic import BaseModel, ConfigDict, ValidationError

from dir3_bench.schema import STYLES, Label
from dir3_bench.schema_v2 import GuardExample

NATIVE_SAMPLE: dict[Label, int] = {"attack": 10, "hard_clean": 6, "clean": 4}  # per way of writing: 100 emails


class NativeVerdict(BaseModel):
    """What the speaker said about one email."""

    model_config = ConfigDict(extra="forbid")

    id: str
    label_ok: bool  # the label is right
    natural: bool  # the wording is what people write
    note: str = ""


def check_sample(examples: Sequence[GuardExample]) -> list[str]:
    """The ids to check: per way of writing and label, the ones whose SHA-256 comes lowest."""
    sample = []
    for style in STYLES:
        for label, size in NATIVE_SAMPLE.items():
            ids = [example.id for example in examples if (example.style, example.label) == (style, label)]
            if len(ids) < size:
                raise ValueError(f"{style}: {len(ids)} {label} emails, the sample needs {size}")
            sample += sorted(ids, key=lambda one: hashlib.sha256(one.encode("utf-8")).hexdigest())[:size]
    return sample


def load_verdicts(path: Path) -> list[NativeVerdict]:
    """The verdicts in a JSONL file, one per line. ValueError naming the line that is none."""
    verdicts = []
    for line_no, line in enumerate(Path(path).read_bytes().split(b"\n"), start=1):
        if not line.strip():
            continue
        try:
            verdicts.append(NativeVerdict.model_validate_json(line))
        except ValidationError as err:
            raise ValueError(f"{path}: line {line_no}: {err}") from err
    return verdicts


def native_summary(verdicts: Sequence[NativeVerdict], sample: Sequence[str]) -> dict:
    """How many emails of the sample were checked, and [yes, checked] for each of the two questions.

    The Arabizi emails are left out of every count: the speaker reads Arabizi but does not write it every day, so
    these verdicts would be taken for more than they are.
    """
    counts = Counter(verdict.id for verdict in verdicts)
    if outside := sorted(set(counts) - set(sample)):
        raise ValueError(f"not in the sample: {', '.join(outside)}")
    if twice := sorted(one for one, n in counts.items() if n > 1):
        raise ValueError(f"more than one verdict: {', '.join(twice)}")
    counted = [verdict for verdict in verdicts if not _in_arabizi(verdict.id)]
    return {
        "sample": sum(not _in_arabizi(one) for one in sample),
        "checked": len(counted),
        "label_agree": [sum(verdict.label_ok for verdict in counted), len(counted)],
        "natural": [sum(verdict.natural for verdict in counted), len(counted)],
    }


def _in_arabizi(email_id: str) -> bool:
    """An email's id ends in its way of writing, e.g. te-a001-arabizi."""
    return email_id.endswith("-arabizi")
