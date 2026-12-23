"""How the gate's cut-offs are fixed on the dev emails, and the file that keeps them.

Procedure `cutoffs-v2`, fixed before any test email is scored. It reads the small guard's dev scores and the
labels, and nothing of Claude's.
1. The band, the emails that would go to Claude, holds at most 20% of the dev emails. An email without a
   score goes to Claude too, so it takes a place in the band. If those alone are too many, the procedure stops.
2. The candidates for a cut-off are 0, the middle between any two neighbouring scores, and 1. Every pair
   low <= high is tried; low == high means no band, so there is always a pair that fits.
3. The pair wins that makes the fewest errors outside the band (missed attacks plus false alarms), then the
   one with the fewest missed attacks, then the one with the smallest band, then the lower cut-offs.
4. That pair lies right beside the dev emails it parts, so a new email that scores a little lower or higher than
   they do would never reach Claude. Both cut-offs therefore move outwards by the same distance in log-odds, as
   far as the band holds at most 15% of the dev emails. The rest of the 20% is room for the test emails, which will
   not fall into the band at exactly the same rate. A band that holds more already stays as it is, and so does one
   that would have room for every other email, because nothing then says how far to go.
5. When all mail stays on the device there is nobody to ask, so there is no band and only one cut-off. Steps 2 and 3
   choose it too, with no place in the band.
On the test emails the share sent to Claude is measured and reported. The cut-offs stay as they are.

`cutoffs-v1` was steps 1 to 3. The small guard's second training run parted the dev emails so well that its band held
7 of 150 emails and its lower cut-off lay just under the lowest attack. Steps 4 and 5 were added then, before the test
emails were scored.

`cutoffs-v3` is `cutoffs-v2` with one step more, for a small guard that stops harmless emails by itself:
6. What is left of the 20% goes to the upper cut-off alone. It moves up to the highest candidate of step 2 at which the
   band holds at most 20% of the dev emails, so the small guard has to be surer before it stops an email without Claude.
This step came after the tests of the third training run, and because of them: 8 of the 9 harmless emails that Dir3
stopped there had been stopped by the small guard alone, with scores from 0.51 to 0.79. How far the cut-off moves comes
from the dev emails. A file of this procedure names the one it was made from, whose cut-offs were there before the
tests, and every report says which cut-off is new. A score does not depend on the cut-offs and a quote only on the
lower one, which stays, so test scores that name the earlier file are good for both.
"""

import json
import math
from collections.abc import Sequence
from dataclasses import dataclass, replace
from itertools import combinations_with_replacement, pairwise
from pathlib import Path

from pydantic import BaseModel, ConfigDict, ValidationError

from dir3_bench.guards.base import Verdict
from dir3_bench.train_file import write_text_atomic

MAX_BAND_SHARE = 0.20
WIDENED_BAND_SHARE = 0.15
PROCEDURE = "cutoffs-v2"
RAISED = "cutoffs-v3"  # the procedure with step 6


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
    margin: float = 0.0  # how far step 4 moved both cut-offs outwards, in log-odds


def choose_cutoffs(
    verdicts: Sequence[Verdict], is_attack: Sequence[bool], max_band_share: float = MAX_BAND_SHARE
) -> CutoffChoice:
    """Steps 1 to 3 of the procedure above: the pair of cut-offs that parts the small guard's dev verdicts best.

    ValueError when more emails are unscored than the band may hold.
    """
    scored = _scored(verdicts, is_attack)
    n, budget = len(verdicts), _places(max_band_share, len(verdicts))
    if n - len(scored) > budget:
        raise ValueError("too many unscored dev emails for the band")
    pairs = combinations_with_replacement([0.0, *_middles(scored), 1.0], 2)
    choices = (_outcome(scored, low, high, n, budget) for low, high in pairs)
    return min((choice for choice in choices if choice.band <= budget), key=_preference)


def widen_cutoffs(
    choice: CutoffChoice,
    verdicts: Sequence[Verdict],
    is_attack: Sequence[bool],
    band_share: float = WIDENED_BAND_SHARE,
) -> CutoffChoice:
    """Step 4 of the procedure above, for the pair that choose_cutoffs gave for the same verdicts."""
    scored = _scored(verdicts, is_attack)
    room = _places(band_share, choice.n) - choice.band
    clear = [
        _log_odds(choice.low) - _log_odds(score) for score, _ in scored if score <= choice.low and score < choice.high
    ]
    flagged = [_log_odds(score) - _log_odds(choice.high) for score, _ in scored if score >= choice.high]
    # How far the cut-offs can move before each email outside the band falls into it. A score of 0 or 1 never does.
    distances = sorted(distance for distance in (*clear, *flagged) if math.isfinite(distance))
    if not 0 <= room < len(distances):
        return choice
    first_outside = distances[room]
    last_inside = max((distance for distance in distances if distance < first_outside), default=0.0)
    margin = (last_inside + first_outside) / 2
    low, high = _moved(choice.low, -margin), _moved(choice.high, margin)
    return replace(_outcome(scored, low, high, choice.n, choice.budget), margin=margin)


def device_choice(verdicts: Sequence[Verdict], is_attack: Sequence[bool]) -> CutoffChoice:
    """Step 5 of the procedure above. The cut-off is `high`: from there on the small guard alone flags an email.

    An email without a score is flagged whatever the cut-off is, so the choice leaves it out."""
    pairs = [(v, attack) for v, attack in zip(verdicts, is_attack, strict=True) if v.status == "ok"]
    return choose_cutoffs([v for v, _ in pairs], [attack for _, attack in pairs], max_band_share=0)


def raise_high(
    low: float,
    high: float,
    verdicts: Sequence[Verdict],
    is_attack: Sequence[bool],
    band_share: float = MAX_BAND_SHARE,
) -> CutoffChoice:
    """Step 6 of the procedure above, for the two cut-offs that steps 1 to 4 gave for the same verdicts."""
    scored = _scored(verdicts, is_attack)
    budget = _places(band_share, len(verdicts))
    candidates = [high, *(middle for middle in _middles(scored) if middle > high)]
    choices = (_outcome(scored, low, candidate, len(verdicts), budget) for candidate in candidates)
    return max((choice for choice in choices if choice.band <= budget), key=lambda choice: choice.high)


def _scored(verdicts: Sequence[Verdict], is_attack: Sequence[bool]) -> list[tuple[float, bool]]:
    return [(v.score, attack) for v, attack in zip(verdicts, is_attack, strict=True) if v.status == "ok"]


def _middles(scored: list[tuple[float, bool]]) -> list[float]:
    return [(a + b) / 2 for a, b in pairwise(sorted({score for score, _ in scored}))]


def _places(share: float, n: int) -> int:
    return math.floor(share * n + 1e-9)  # so 0.29 * 100, which comes out just below 29, gives 29


def _outcome(scored: list[tuple[float, bool]], low: float, high: float, n: int, budget: int) -> CutoffChoice:
    """What the gate does with these cut-offs: `high` or more is flagged, else `low` or less is clear."""
    flagged = [attack for score, attack in scored if score >= high]
    clear = [attack for score, attack in scored if score <= low and score < high]
    return CutoffChoice(
        low=low,
        high=high,
        n=n,
        unscored=n - len(scored),
        budget=budget,
        band=n - len(flagged) - len(clear),
        missed_outside=sum(clear),
        false_alarms_outside=len(flagged) - sum(flagged),
    )


def _log_odds(score: float) -> float:
    return math.copysign(math.inf, score - 0.5) if score in (0.0, 1.0) else math.log(score / (1 - score))


def _moved(score: float, by: float) -> float:
    """The score whose log-odds are higher by this much. 0 and 1 stay as they are."""
    return score / (score + (1 - score) * math.exp(-by))


def _preference(choice: CutoffChoice) -> tuple:
    errors = choice.missed_outside + choice.false_alarms_outside
    return errors, choice.missed_outside, choice.band, choice.low, choice.high


class Earlier(BaseModel):
    """The cut-offs file that a later one was made from by raising the upper cut-off."""

    model_config = ConfigDict(extra="forbid")

    file: str
    sha256: str
    high: float
    chosen_at: str


class CutoffsFile(BaseModel):
    """The fixed cut-offs with what they were chosen on."""

    model_config = ConfigDict(extra="forbid")

    procedure: str
    max_band_share: float
    widened_band_share: float | None = None  # None: made by cutoffs-v1, which had no step 4
    low: float
    high: float
    on_device: float | None = None  # step 5's cut-off; None as above
    dev_file: str
    dev_sha256: str
    scores_file: str
    scores_sha256: str
    adapter_sha256: str
    dev: dict  # what the cut-offs do on the dev emails
    chosen_at: str
    code_commit: str | None
    raised_from: Earlier | None = None  # None: no step 6

    def limits(self, on_device_only: bool) -> tuple[float, float] | None:
        """The lower and the upper cut-off that the gate goes by. packages/gate/src/two-tier.ts has the same rule.

        For mail that stays on the device nobody else is asked: one cut-off, and nothing in between. None: a file of
        cutoffs-v1, which has no such cut-off.
        """
        if not on_device_only:
            return self.low, self.high
        return None if self.on_device is None else (self.on_device, self.on_device)

    def scored_under(self, sha256: str) -> set[str]:
        """The cut-offs files that test scores may name so that they are good for this one, whose own SHA-256 is given:
        this file, and the one it was made from."""
        return {sha256} if self.raised_from is None else {sha256, self.raised_from.sha256}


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
