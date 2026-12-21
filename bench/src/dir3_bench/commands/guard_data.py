"""Commands for the guard's data files: validate intents and rows, check the splits, merge parts.

Each prints its problems one per line and exits 1 when it printed any.
"""

import argparse
from pathlib import Path

from dir3_bench.neardup import NEAR_DUP_LIMIT
from dir3_bench.schema import load_examples
from dir3_bench.schema_v2 import (
    check_split_disjoint,
    load_guard_examples,
    load_intents,
    load_roster,
    merge_guard_rows,
    roster_problems,
    validate_guard_set,
    validate_intents,
    write_guard_examples,
)


def _report(problems: list[str], ok: str) -> int:
    for problem in problems:
        print(problem)
    if problems:
        return 1
    print(ok)
    return 0


def _validate_intents(args: argparse.Namespace) -> int:
    try:
        roster = load_roster(args.roster)
        intents = load_intents(args.path)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    problems = validate_intents(intents, roster.split, roster)
    return _report(problems, f"OK {len(intents)} intents ({roster.split})")


def _validate_guard(args: argparse.Namespace) -> int:
    try:
        roster = load_roster(args.roster)
        intents = load_intents(args.intents)
        rows = load_guard_examples(args.path)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    problems = validate_guard_set(rows, roster.split, roster, intents, partial=args.partial)
    scope = f"{roster.split}, partial" if args.partial else roster.split
    return _report(problems, f"OK {len(rows)} examples ({scope})")


def _check_splits(args: argparse.Namespace) -> int:
    try:
        train_roster = load_roster(args.train_roster)
        test_roster = load_roster(args.test_roster)
        if args.train is None and args.test is None and args.dev is None:
            return _report(roster_problems(train_roster, test_roster), "OK rosters disjoint")
        train = load_guard_examples(args.train) if args.train else []
        test = load_guard_examples(args.test) if args.test else []
        dev = load_examples(args.dev) if args.dev else []
    except (OSError, ValueError) as err:
        print(err)
        return 1
    problems, summary = check_split_disjoint(train, test, train_roster, test_roster, dev)
    measured = []
    if args.train and args.test:
        measured.append(f"test vs train max {summary.test_vs_train_max:.3f}")
    if args.train and args.dev:
        measured.append(f"train vs dev max {summary.train_vs_dev_max:.3f}")
    ok = "OK splits disjoint"
    if measured:
        ok += f"; near-duplicate containment: {', '.join(measured)} (limit {NEAR_DUP_LIMIT:g})"
    return _report(problems, ok)


def _merge_guard(args: argparse.Namespace) -> int:
    try:
        existing = load_guard_examples(args.into) if args.into.exists() else []
        new = [row for part in args.parts for row in load_guard_examples(part)]
        merged = merge_guard_rows(existing, new)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    args.into.parent.mkdir(parents=True, exist_ok=True)
    write_guard_examples(merged, args.into)
    print(f"merged {len(new)} rows into {args.into} (now {len(merged)})")
    return 0


def register(subparsers) -> None:
    validate = subparsers.add_parser("validate-intents", help="check a split's intents file against the intent rules")
    validate.add_argument("path", type=Path, help="intents JSONL file")
    validate.add_argument("--roster", type=Path, required=True, help="the split's roster JSON (sets the split)")
    validate.set_defaults(func=_validate_intents)

    guard = subparsers.add_parser("validate-guard", help="check a split's example rows against the row rules")
    guard.add_argument("path", type=Path, help="rows JSONL file")
    guard.add_argument("--roster", type=Path, required=True, help="the split's roster JSON (sets the split)")
    guard.add_argument("--intents", type=Path, required=True, help="the split's intents JSONL file")
    guard.add_argument("--partial", action="store_true", help="skip the check that every intent is in every style")
    guard.set_defaults(func=_validate_guard)

    splits = subparsers.add_parser(
        "check-splits", help="check that train and test share no name, target or near-copy, and train no dev near-copy"
    )
    splits.add_argument("--train-roster", type=Path, required=True)
    splits.add_argument("--test-roster", type=Path, required=True)
    splits.add_argument("--train", type=Path, help="train rows JSONL")
    splits.add_argument("--test", type=Path, help="test rows JSONL")
    splits.add_argument("--dev", type=Path, help="dev rows JSONL (the probe set)")
    splits.set_defaults(func=_check_splits)

    merge = subparsers.add_parser("merge-guard", help="merge part files into a rows file in canonical order")
    merge.add_argument("--into", type=Path, required=True, help="rows JSONL file to merge into (created if missing)")
    merge.add_argument("parts", type=Path, nargs="+", help="part files to add")
    merge.set_defaults(func=_merge_guard)
