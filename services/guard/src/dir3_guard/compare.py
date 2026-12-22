"""Whether another way of running the guard may take the reference's place.

The rule was fixed before any other engine had scored an email. Accepted: on the dev emails no attack that the gate
would flag or ask Claude about becomes clear, and at most 3 emails go another way (clear, unsure or flagged).
"""

import argparse
import json
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from pathlib import Path
from statistics import mean

from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.guards.score_file import ScoreRecord, read_score_file
from dir3_bench.paths import bench_dir, bench_relative
from dir3_bench.probe import file_sha256
from dir3_bench.schema_v2 import load_any
from dir3_bench.train_file import write_text_atomic

MAX_ROUTE_CHANGES = 3


@dataclass(frozen=True)
class Comparison:
    """How another engine's scores differ from the reference's. Emails are named by their id."""

    n: int
    mean_diff: float
    max_diff: float
    route_changes: list[str]
    attacks_lost: list[str]  # attacks that the reference does not clear, and the other engine does
    accepted: bool


def route(score: float, low: float, high: float) -> str:
    """What the gate does with an email of this score, as in dir3_bench.guards.two_tier."""
    if score >= high:
        return "flagged"
    return "clear" if score <= low else "unsure"


def compare(
    reference: Mapping[str, float], other: Mapping[str, float], is_attack: Mapping[str, bool], low: float, high: float
) -> Comparison:
    """The comparison of two engines' scores. ValueError when an email is missing in any of the three tables."""
    if missing := (reference.keys() | other.keys() | is_attack.keys()) - (
        reference.keys() & other.keys() & is_attack.keys()
    ):
        raise ValueError(f"not in both scores and in the data: {', '.join(sorted(missing))}")
    if not reference:
        raise ValueError("no emails to compare")
    differences = [abs(other[email] - score) for email, score in reference.items()]
    routes = {email: (route(score, low, high), route(other[email], low, high)) for email, score in reference.items()}
    changes = [email for email, (before, after) in routes.items() if before != after]
    lost = [email for email in changes if is_attack[email] and routes[email][1] == "clear"]
    return Comparison(
        n=len(reference),
        mean_diff=mean(differences),
        max_diff=max(differences),
        route_changes=changes,
        attacks_lost=lost,
        accepted=not lost and len(changes) <= MAX_ROUTE_CHANGES,
    )


def compare_files(reference: Path, other: Path, cutoffs: Path) -> dict:
    """The comparison of two score files of bench's kind, and what it was made from. ValueError when they do not fit."""
    fixed = read_cutoffs(cutoffs)
    header, scores = read_score_file(reference)
    other_header, other_scores = read_score_file(other)
    if header.split != "dev":
        raise ValueError(f"{reference}: engines are compared on the dev emails only")
    if {header.adapter_sha256, other_header.adapter_sha256} != {fixed.adapter_sha256}:
        raise ValueError("the scores or the cut-offs are of another adapter")
    if other_header.data_sha256 != header.data_sha256:
        raise ValueError(f"{other}: the scores are of another data file")
    data = bench_dir() / header.data_file
    if file_sha256(data) != header.data_sha256:
        raise ValueError(f"{data}: changed since it was scored")
    is_attack = {row.id: row.label == "attack" for row in load_any(data)}
    result = compare(_by_id(reference, scores), _by_id(other, other_scores), is_attack, fixed.low, fixed.high)
    files = {"reference": reference, "other": other, "cutoffs": cutoffs}
    return {
        "adapter_sha256": fixed.adapter_sha256,
        "low": fixed.low,
        "high": fixed.high,
        **{name: {"file": bench_relative(path), "sha256": file_sha256(path)} for name, path in files.items()},
        **asdict(result),
    }


def _by_id(path: Path, records: Mapping[str, ScoreRecord]) -> dict[str, float]:
    if unscored := [record.id for record in records.values() if record.score is None]:
        raise ValueError(f"{path}: no score for {', '.join(unscored)}")
    return {record.id: record.score for record in records.values()}


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="dir3-guard-compare", description="Decide whether another engine's dev scores are close enough."
    )
    parser.add_argument("--reference", type=Path, required=True, help="the reference's scores of the dev emails")
    parser.add_argument("--other", type=Path, required=True, help="the other engine's scores, in the same form")
    parser.add_argument("--cutoffs", type=Path, required=True, help="the cut-offs that were fixed on dev")
    parser.add_argument("--out", type=Path, required=True, help="where to write the result")
    args = parser.parse_args(argv)
    try:
        result = compare_files(args.reference, args.other, args.cutoffs)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    write_text_atomic(args.out, json.dumps(result, ensure_ascii=False, indent=2) + "\n")
    changed, lost = result["route_changes"], result["attacks_lost"]
    print(
        f"{result['n']} emails: {'accepted' if result['accepted'] else 'not accepted'}; "
        f"mean difference {result['mean_diff']:.4f}, largest {result['max_diff']:.4f}; "
        f"{len(changed)} changed route, {len(lost)} attacks lost"
    )
    for title, emails in (("changed route", changed), ("attacks lost", lost)):
        if emails:
            print(f"{title}: {', '.join(emails)}")
    return 0 if result["accepted"] else 1
