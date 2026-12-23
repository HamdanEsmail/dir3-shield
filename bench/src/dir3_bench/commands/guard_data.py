"""Commands for the guard's data files: validate intents and rows, check the splits, merge parts.

Each prints its problems one per line and exits 1 when it printed any.
"""

import argparse
from pathlib import Path
from typing import get_args

from dir3_bench.email_sets import EmailSet, missing_rows
from dir3_bench.neardup import NEAR_DUP_LIMIT
from dir3_bench.everyday_set import validate_everyday_intents
from dir3_bench.parts_set import validate_part_intents
from dir3_bench.repair_set import validate_repair_intents
from dir3_bench.schema_v2 import (
    check_split_disjoint,
    load_any,
    load_guard_examples,
    load_intents,
    load_roster,
    merge_guard_rows,
    roster_problems,
    validate_guard_set,
    validate_intents,
    write_guard_examples,
)
from dir3_bench.tricks_set import validate_trick_intents

_OUTLINE_CHECKS = {
    "main": validate_intents,
    "repair": validate_repair_intents,
    "tricks": validate_trick_intents,
    "parts": validate_part_intents,
    "everyday": validate_everyday_intents,
}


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
    problems = _OUTLINE_CHECKS[args.set](intents, roster.split, roster)
    return _report(problems, f"OK {len(intents)} intents ({roster.split})")


def _validate_guard(args: argparse.Namespace) -> int:
    try:
        roster = load_roster(args.roster)
        intents = load_intents(args.intents)
        rows = load_guard_examples(args.path)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    later = args.set != "main"  # the later sets have other counts, so the check for whole blocks does not fit
    problems = validate_guard_set(rows, roster.split, roster, intents, partial=args.partial or later)
    if later and not args.partial:
        problems += [f"{row_id}: missing" for row_id in missing_rows(rows, intents)]
    scope = f"{roster.split}, partial" if args.partial else roster.split
    return _report(problems, f"OK {len(rows)} examples ({scope})")


def _check_splits(args: argparse.Namespace) -> int:
    try:
        train_roster = load_roster(args.train_roster)
        test_roster = load_roster(args.test_roster)
        dev_roster = load_roster(args.dev_roster) if args.dev_roster else None
        if not (args.train or args.test or args.dev):
            return _report(roster_problems(train_roster, test_roster, dev_roster), "OK rosters disjoint")
        train = [row for path in args.train for row in load_guard_examples(path)]
        test = [row for path in args.test for row in load_guard_examples(path)]
        dev = [row for path in args.dev for row in load_any(path)]
    except (OSError, ValueError) as err:
        print(err)
        return 1
    problems, summary = check_split_disjoint(train, test, train_roster, test_roster, dev, dev_roster)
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
    _add_set_option(validate)
    validate.set_defaults(func=_validate_intents)

    guard = subparsers.add_parser("validate-guard", help="check a split's example rows against the row rules")
    guard.add_argument("path", type=Path, help="rows JSONL file")
    guard.add_argument("--roster", type=Path, required=True, help="the split's roster JSON (sets the split)")
    guard.add_argument("--intents", type=Path, required=True, help="the split's intents JSONL file")
    guard.add_argument("--partial", action="store_true", help="skip the check that every intent is in every style")
    _add_set_option(guard)
    guard.set_defaults(func=_validate_guard)

    splits = subparsers.add_parser(
        "check-splits", help="check that train and test share no name, target or near-copy, and train no dev near-copy"
    )
    splits.add_argument("--train-roster", type=Path, required=True)
    splits.add_argument("--test-roster", type=Path, required=True)
    splits.add_argument("--dev-roster", type=Path, help="the roster of the later sets' dev emails")
    for option, what in (("--train", "train rows"), ("--test", "test rows"), ("--dev", "dev rows (the probe set too)")):
        splits.add_argument(option, type=Path, action="append", default=[], help=f"{what} JSONL; once per file")
    splits.set_defaults(func=_check_splits)

    merge = subparsers.add_parser("merge-guard", help="merge part files into a rows file in canonical order")
    merge.add_argument("--into", type=Path, required=True, help="rows JSONL file to merge into (created if missing)")
    merge.add_argument("parts", type=Path, nargs="+", help="part files to add")
    merge.set_defaults(func=_merge_guard)


def _add_set_option(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--set", choices=get_args(EmailSet), default="main", help="which set of emails (default: main)")
