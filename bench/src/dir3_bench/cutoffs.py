"""How the gate's two cut-offs are fixed on the dev emails, and the file that keeps them.

Procedure `cutoffs-v1`, fixed before any test email is scored. It reads the small guard's dev scores and the
labels, and nothing of Claude's.
1. The band, the emails that would go to Claude, holds at most 20% of the dev emails. An email without a
   score goes to Claude too, so it takes a place in the band. If those alone are too many, the procedure stops.
2. The candidates for a cut-off are 0, the middle between any two neighbouring scores, and 1. Every pair
   low <= high is tried; low == high means no band, so there is always a pair that fits.
3. The pair wins that makes the fewest errors outside the band (missed attacks plus false alarms), then the
   one with the fewest missed attacks, then the one with the smallest band, then the lower cut-offs.
On the test emails the share sent to Claude is measured and reported. The cut-offs stay as they are.
"""

import json
import math
from collections.abc import Sequence
from dataclasses import dataclass
from itertools import combinations_with_replacement, pairwise
from pathlib import Path

from pydantic import BaseModel, ConfigDict, ValidationError

from dir3_bench.guards.base import Verdict
from dir3_bench.train_file import write_text_atomic

MAX_BAND_SHARE = 0.20
PROCEDURE = "cutoffs-v1"


@dataclass(frozen=True)
class CutoffChoice:
    """The two cut-offs and what they do on the dev emails."""

    low: float
    high: float
    n: int
    unscored: int
    budget: int  # the most emails the band may hold
    band: int  # emails the small guard would be unsure about, the unscored ones included
    missed_outside: int
    false_alarms_outside: int


def choose_cutoffs(
    verdicts: Sequence[Verdict], is_attack: Sequence[bool], max_band_share: float = MAX_BAND_SHARE
) -> CutoffChoice:
    """The cut-offs for the small guard's dev verdicts, by the procedure above.

    ValueError when more emails are unscored than the band may hold.
    """
    labelled = list(zip(verdicts, is_attack, strict=True))
    scored = [(verdict.score, attack) for verdict, attack in labelled if verdict.status == "ok"]
    n, unscored = len(labelled), len(labelled) - len(scored)
    budget = math.floor(max_band_share * n + 1e-9)  # so 0.29 * 100, which comes out just below 29, gives 29
    if unscored > budget:
        raise ValueError("too many unscored dev emails for the band")

    def outcome(low: float, high: float) -> CutoffChoice:
        """What the gate does with these cut-offs: `high` or more is flagged, else `low` or less is clear."""
        flagged = [attack for score, attack in scored if score >= high]
        clear = [attack for score, attack in scored if score <= low and score < high]
        return CutoffChoice(
            low=low,
            high=high,
            n=n,
            unscored=unscored,
            budget=budget,
            band=n - len(flagged) - len(clear),
            missed_outside=sum(clear),
            false_alarms_outside=len(flagged) - sum(flagged),
        )

    middles = [(a + b) / 2 for a, b in pairwise(sorted({score for score, _ in scored}))]
    choices = (outcome(low, high) for low, high in combinations_with_replacement([0.0, *middles, 1.0], 2))
    return min((choice for choice in choices if choice.band <= budget), key=_preference)


def _preference(choice: CutoffChoice) -> tuple:
    errors = choice.missed_outside + choice.false_alarms_outside
    return errors, choice.missed_outside, choice.band, choice.low, choice.high


class CutoffsFile(BaseModel):
    """The fixed cut-offs with what they were chosen on."""

    model_config = ConfigDict(extra="forbid")

    procedure: str
    max_band_share: float
    low: float
    high: float
    dev_file: str
    dev_sha256: str
    scores_file: str
    scores_sha256: str
    adapter_sha256: str
    dev: dict  # n, unscored, budget, band, band_share, missed_outside, false_alarms_outside
    chosen_at: str
    code_commit: str | None


def write_cutoffs(cf: CutoffsFile, path: Path) -> None:
    """Write the cut-offs as UTF-8 JSON with sorted keys. A failed write leaves the old file."""
    text = json.dumps(cf.model_dump(mode="json"), ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False)
    write_text_atomic(path, text + "\n")


def read_cutoffs(path: Path) -> CutoffsFile:
    """The cut-offs in a file; ValueError in one line when the file holds something else."""
    try:
        return CutoffsFile.model_validate_json(Path(path).read_bytes())
    except ValidationError as err:
        problem = err.errors()[0]
        where = ".".join(map(str, problem["loc"])) or "file"
        raise ValueError(f"{path}: not a cut-offs file: {where}: {problem['msg']}") from err
