"""Commands that turn an evaluation into the evidence report, its chart and the README's results block."""

import argparse
import json
import os
from pathlib import Path

from dir3_bench.dataset_notes import StaleNotes, notes_for
from dir3_bench.evidence_chart import render_evidence_chart
from dir3_bench.evidence_report import render_evidence
from dir3_bench.native_check import check_sample, load_verdicts, native_summary
from dir3_bench.paths import bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.readme_block import readme_block, replace_block
from dir3_bench.schema_v2 import AnyExample, load_any
from dir3_bench.site_data import site_data
from dir3_bench.train_file import write_text_atomic

# Where Stage 1A keeps the report and the chart, as the README links to them.
REPORT_LINK, CHART_LINK = "docs/evidence-report.md", "docs/assets/evidence-chart.png"


def _evidence(args: argparse.Namespace) -> int:
    """Write the report and the chart. When something does not fit, the old files stay as they are."""
    try:
        doc = _read_evaluation(args.results)
        examples = _emails(doc)
        held_out = doc["split"] == "test"
        try:
            notes = notes_for(args.notes or bench_dir() / "data" / "notes", doc["data_file"], doc["data_sha256"])
        except FileNotFoundError:
            if held_out:
                raise
            notes = None  # the dev emails may go without notes
        native_file = args.native or bench_dir() / "data" / "guard" / "native_check_test_v1.jsonl"
        native = None
        if held_out and native_file.exists():
            native = native_summary(load_verdicts(native_file), check_sample(examples))
        chart = Path(os.path.relpath(args.chart, args.md.parent)).as_posix()
        text = render_evidence(doc, notes, native, examples, chart=chart)
        render_evidence_chart(doc, args.chart)
        write_text_atomic(args.md, text)
    except (OSError, ValueError, StaleNotes) as err:
        print(err)
        return 1
    print(f"wrote {args.md}\nwrote {args.chart}")
    return 0


def _read_evaluation(path: Path) -> dict:
    doc = json.loads(path.read_text(encoding="utf-8"))
    if doc.get("kind") != "evaluation":
        raise ValueError(f"{path} is not an evaluation document")
    return doc


def _emails(doc: dict) -> list[AnyExample]:
    """The emails the document is about, from the file it names in the bench folder."""
    path = bench_dir() / doc["data_file"]
    if file_sha256(path) != doc["data_sha256"]:
        raise ValueError(f"{path} is not the file that was evaluated: it has changed since")
    return load_any(path)


def _readme_block(args: argparse.Namespace) -> int:
    """Put the results into the README, or with --check only compare: 1 when they differ. 2: neither could be done."""
    try:
        block = readme_block(_read_evaluation(args.results), REPORT_LINK, CHART_LINK)
        readme = args.readme.read_text(encoding="utf-8")
        updated = replace_block(readme, block)
    except (OSError, ValueError) as err:
        print(err)
        return 2
    if args.check:
        if updated == readme:
            return 0
        print(f"the results block in {args.readme} differs from {args.results}; run readme-block without --check")
        return 1
    write_text_atomic(args.readme, updated)
    print("README block updated")
    return 0


def _site_data(args: argparse.Namespace) -> int:
    """Write what the site shows of the results, or with --check only compare, like readme-block."""
    try:
        doc = _read_evaluation(args.results)
        text = json.dumps(site_data(doc, _emails(doc)), ensure_ascii=False, indent=1) + "\n"
        current = args.out.read_text(encoding="utf-8") if args.out.exists() else None
    except (OSError, ValueError) as err:
        print(err)
        return 2
    if args.check:
        if current == text:
            return 0
        print(f"{args.out} differs from {args.results}; run site-data without --check")
        return 1
    write_text_atomic(args.out, text)
    print(f"wrote {args.out}")
    return 0


def _native_check_sample(args: argparse.Namespace) -> int:
    try:
        sample = check_sample(load_any(args.data))
    except (OSError, ValueError) as err:
        print(err)
        return 1
    print("\n".join(sample))
    return 0


def register(subparsers) -> None:
    evidence = subparsers.add_parser("evidence", help="write the evidence report and its chart from results.json")
    evidence.add_argument("results", type=Path, help="the results.json that evaluate wrote")
    evidence.add_argument("--md", type=Path, required=True, help="where to write the report")
    evidence.add_argument("--chart", type=Path, required=True, help="where to write the chart, a PNG file")
    evidence.add_argument("--notes", type=Path, help="folder with the notes on the data files (default: data/notes)")
    evidence.add_argument(
        "--native",
        type=Path,
        help="a native speaker's verdicts on the sampled test emails (default: data/guard/native_check_test_v1.jsonl); "
        "left out when the file does not exist",
    )
    evidence.set_defaults(func=_evidence)

    block = subparsers.add_parser("readme-block", help="put the test results between the README's two markers")
    block.add_argument("results", type=Path, help="the results.json of the test emails")
    block.add_argument("--readme", type=Path, required=True)
    block.add_argument("--check", action="store_true", help="write nothing; exit 1 when the block differs")
    block.set_defaults(func=_readme_block)

    site = subparsers.add_parser("site-data", help="write what the site's evidence page shows of the test results")
    site.add_argument("results", type=Path, help="the results.json of the test emails")
    site.add_argument("--out", type=Path, required=True, help="the JSON file that the page reads")
    site.add_argument("--check", action="store_true", help="write nothing; exit 1 when the file differs")
    site.set_defaults(func=_site_data)

    sample = subparsers.add_parser("native-check-sample", help="print the ids of the emails a native speaker checks")
    sample.add_argument("--data", type=Path, required=True, help="the test rows JSONL")
    sample.set_defaults(func=_native_check_sample)
