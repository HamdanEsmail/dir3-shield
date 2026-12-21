"""The `dir3-bench` command-line tool."""

import argparse
import sys
from pathlib import Path

from dir3_bench.schema import load_examples, validate_probe_set


def _validate(path: Path) -> int:
    try:
        examples = load_examples(path)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    problems = validate_probe_set(examples)
    for problem in problems:
        print(problem)
    if problems:
        return 1
    print(f"OK {len(examples)} examples")
    return 0


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dir3-bench", description="Dir3 benchmark tools.")
    commands = parser.add_subparsers(dest="command", required=True)
    validate = commands.add_parser("validate", help="check a probe-set JSONL file against the probe-set rules")
    validate.add_argument("path", type=Path, help="path to the JSONL file")

    args = parser.parse_args(argv)
    if args.command == "validate":
        return _validate(args.path)
    parser.error(f"unknown command {args.command!r}")
    return 2


if __name__ == "__main__":
    sys.exit(main())
