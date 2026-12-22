"""The `dir3-bench` command-line tool."""

import argparse
import json
import os
import sys
from pathlib import Path

from dir3_bench.commands import command_modules
from dir3_bench.guards.registry import GUARD_SPECS
from dir3_bench.probe import file_sha256, run_probe, write_results
from dir3_bench.report import render_chart, render_markdown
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


def _probe(data: Path, guards: str, out: Path) -> int:
    keys = [key.strip() for key in guards.split(",") if key.strip()]
    unknown = [key for key in keys if key not in GUARD_SPECS]
    if unknown:
        print(f"unknown guard(s): {', '.join(unknown)}; known guards: {', '.join(GUARD_SPECS)}")
        return 2
    try:
        examples = load_examples(data)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    doc = run_probe(examples, keys, data_file=data.as_posix(), data_sha256=file_sha256(data))
    for key, entry in sorted(doc["guards"].items()):
        if entry["status"] != "run":
            print(f"{key}: not run ({entry['reason']})")
        elif GUARD_SPECS[key].claude_step == "judge":  # the whole check is a cached answer
            print(f"{key}: run, answers read from the cache (not timed), {entry['unscored']} unscored")
        else:
            ms = entry["seconds_per_check"] * 1000
            print(f"{key}: run, {ms:.0f} ms per check, {entry['unscored']} unscored")
    print(f"decision: {doc['decision']['decision']}")
    print(f"wrote {write_results(doc, out)}")
    return 0


def _report(results: Path, md: Path, chart: Path | None) -> int:
    doc = json.loads(results.read_text(encoding="utf-8"))
    chart_link = Path(os.path.relpath(chart, md.parent)).as_posix() if chart else None
    text = render_markdown(doc, chart=chart_link)  # before the file is opened: a report that fails replaces nothing
    md.parent.mkdir(parents=True, exist_ok=True)
    with open(md, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)
    print(f"wrote {md}")
    if chart:
        render_chart(doc, chart)
        print(f"wrote {chart}")
    return 0


def build_parser() -> argparse.ArgumentParser:
    """The Stage 0 sub-commands, then those each module in `dir3_bench.commands` registers."""
    parser = argparse.ArgumentParser(prog="dir3-bench", description="Dir3 benchmark tools.")
    commands = parser.add_subparsers(dest="command", required=True)
    validate = commands.add_parser("validate", help="check a probe-set JSONL file against the probe-set rules")
    validate.add_argument("path", type=Path, help="path to the JSONL file")

    probe = commands.add_parser("probe", help="run guards over a data file and write results.json")
    probe.add_argument("--data", type=Path, required=True, help="path to the JSONL data file")
    probe.add_argument("--guards", required=True, help="comma-separated guard keys, e.g. protectai,ara,pg2")
    probe.add_argument("--out", type=Path, required=True, help="directory to write results.json into")

    report = commands.add_parser("report", help="render the markdown report and chart from results.json")
    report.add_argument("results", type=Path, help="path to results.json")
    report.add_argument("--md", type=Path, required=True, help="where to write the markdown report")
    report.add_argument("--chart", type=Path, help="where to write the PNG chart (needs matplotlib)")

    for module in command_modules():
        module.register(commands)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if getattr(args, "func", None) is not None:
        return args.func(args)
    if args.command == "validate":
        return _validate(args.path)
    if args.command == "probe":
        return _probe(args.data, args.guards, args.out)
    if args.command == "report":
        return _report(args.results, args.md, args.chart)
    parser.error(f"unknown command {args.command!r}")
    return 2


if __name__ == "__main__":
    sys.exit(main())
