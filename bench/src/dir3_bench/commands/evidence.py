"""Commands that turn an evaluation into a report, its chart, the README's results block and the site's data."""

import argparse
import json
import os
from pathlib import Path

from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.dataset_notes import StaleNotes, notes_for
from dir3_bench.doors import Lesson, doors_data
from dir3_bench.doors_report import KNEW_NOTHING_OF_IT, render_doors
from dir3_bench.evidence_chart import chart_spec, drawn_from, render_evidence_chart
from dir3_bench.evidence_report import CardTime, CutoffsFirst, SecondReading, render_evidence
from dir3_bench.guards.score_file import adapter_score_files, read_score_file
from dir3_bench.native_check import check_sample, load_verdicts, native_summary
from dir3_bench.paths import bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.readme_block import readme_block, replace_block
from dir3_bench.schema_v2 import AnyExample, load_any
from dir3_bench.site_data import site_data
from dir3_bench.train_file import write_text_atomic

REPORT_LINK = "docs/evidence-report.md"  # as the README links to it


def _evidence(args: argparse.Namespace) -> int:
    """Write the report and the chart, or with --check only compare: 1 when one of them is another than the results
    give. When something does not fit, the old files stay as they are."""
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
        order = _cutoffs_first(doc)
        about = {"before": _before_the_training(doc), "second": _second_reading(doc)}
        text = render_evidence(doc, notes, native, examples, chart=chart, order=order, card=_card_time(doc), **about)
        spec = chart_spec(doc, cutoffs_first=order is not None)
        if args.check:
            old = {args.md: args.md.read_text(encoding="utf-8") == text, args.chart: drawn_from(args.chart, spec)}
            for path in (path for path, same in old.items() if not same):
                print(f"{path} differs from {args.results}; run evidence without --check")
            return 0 if all(old.values()) else 1
        render_evidence_chart(spec, args.chart)
        write_text_atomic(args.md, text)
    except (OSError, ValueError, StaleNotes) as err:
        print(err)
        return 1
    print(f"wrote {args.md}\nwrote {args.chart}")
    return 0


def _cutoffs_first(doc: dict) -> CutoffsFirst | None:
    """When the cut-offs were chosen and when the small guard began with the test emails, from the two files. None
    when the files do not show that the cut-offs came before, for example because they are not there. When the upper one
    was raised after the test, the time is that of the lower one, and that of the raise stands beside it."""
    given = doc["cutoffs"]
    if given is None or doc["split"] != "test" or not (path := bench_dir() / given["file"]).exists():
        return None
    cutoffs = read_cutoffs(path)
    scored = [
        header
        for _, header, _ in adapter_score_files(bench_dir() / "results" / "guard", cutoffs.adapter_sha256)
        if header.data_sha256 == doc["data_sha256"]
    ]
    named = {header.cutoffs_sha256 for header in scored}
    if not scored or file_sha256(path) != given["sha256"] or named - cutoffs.scored_under(given["sha256"]):
        return None
    began = min(header.started_at for header in scored)  # all stamps are UTC in one form, so they sort by time
    if cutoffs.chosen_at < began:
        return CutoffsFirst(cutoffs.chosen_at, began)
    earlier = cutoffs.raised_from
    return CutoffsFirst(earlier.chosen_at, began, cutoffs.chosen_at) if earlier and earlier.chosen_at < began else None


def _card_time(doc: dict) -> CardTime | None:
    """The small guard on the site's graphics card, from the scores that dir3-guard-compare accepted. None when that
    was another guard than the document's."""
    folder = bench_dir() / "results" / "engines" / "zerogpu"
    if not (folder / "compare.json").exists():
        return None
    compared = json.loads((folder / "compare.json").read_text(encoding="utf-8"))
    if doc["cutoffs"] is None or compared["cutoffs"]["sha256"] != doc["cutoffs"]["sha256"]:
        return None
    scores = folder / "scores.jsonl"
    if not compared["accepted"] or file_sha256(scores) != compared["other"]["sha256"]:
        raise ValueError(f"{scores} is not the file that was compared and accepted")
    times = [record.score_ms for record in read_score_file(scores)[1].values()]
    return CardTime(
        n=len(times),
        ms=sum(times) / len(times),
        max_diff=compared["max_diff"],
        file="results/engines/zerogpu/compare.json",
    )


def _before_the_training(doc: dict) -> dict | None:
    """What the small guard's model did with the same emails before its training; None when nobody has asked it."""
    paths = sorted((bench_dir() / "results" / "eval" / "before_training").glob("*/results.json"))
    same = [found for path in paths if (found := _read_evaluation(path))["data_sha256"] == doc["data_sha256"]]
    return same[0] if same else None


def _second_reading(doc: dict) -> SecondReading | None:
    """What is left of the emails that the check stopped. None when that was not measured, or with other cut-offs."""
    folder = bench_dir() / "results" / "eval" / "rests"
    if not (folder / "results.json").exists():
        return None
    rests = _read_evaluation(folder / "results.json")
    cuts = [cuts for cuts in json.loads((folder / "cuts.json").read_text("utf-8")) if cuts["emails"] == doc["data_file"]]
    if not cuts or doc["cutoffs"] is None or rests["cutoffs"]["sha256"] != doc["cutoffs"]["sha256"]:
        return None
    return SecondReading(rests, cuts[0])


def _lesson(doc: dict) -> Lesson | None:
    """What the small guard had been shown of the mail repair before it read these emails. None when it was nothing, or
    when the guard that had been shown nothing has not read them."""
    if doc["cutoffs"] is None or doc["cutoffs"]["sha256"] in KNEW_NOTHING_OF_IT:
        return None
    for path in sorted((bench_dir() / "results" / "eval" / "repair").glob("*/results.json")):
        earlier = _read_evaluation(path)
        if earlier["data_sha256"] == doc["data_sha256"] and earlier["cutoffs"]["sha256"] in KNEW_NOTHING_OF_IT:
            return Lesson(len(load_any(bench_dir() / "data" / "guard" / "train_repair_v1.jsonl")), earlier)
    return None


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
        doc = _read_evaluation(args.results)
        block = readme_block(doc, _emails(doc), REPORT_LINK)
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
        data = site_data(doc, _emails(doc), before=_before_the_training(doc))
        text = json.dumps(data, ensure_ascii=False, indent=1) + "\n"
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


def _doors(args: argparse.Namespace) -> int:
    """Write the report on Dir3's two doors and what the site shows of it, or with --check only compare: 1 when one of
    the two is another than the results give."""
    try:
        doc = _read_evaluation(args.results)
        examples = _emails(doc)
        door = json.loads((args.results.parent.parent / "second_door.json").read_text(encoding="utf-8"))
        trials = json.loads((bench_dir().parent / "scenes/recordings/trials.json").read_text(encoding="utf-8"))
        notes = notes_for(bench_dir() / "data" / "notes", doc["data_file"], doc["data_sha256"])
        before, second, lesson = _before_the_training(doc), _second_reading(doc), _lesson(doc)
        site = doors_data(doc, door, examples, cuts=second and second.cuts, lesson=lesson)
        texts = {
            args.md: render_doors(doc, door, trials, notes, examples, before=before, second=second, lesson=lesson),
            args.site: json.dumps(site, ensure_ascii=False, indent=1) + "\n",
        }
        old = {path: path.read_text(encoding="utf-8") if path.exists() else None for path in texts}
    except (OSError, ValueError, StaleNotes) as err:
        print(err)
        return 1
    for path, text in texts.items():
        if args.check and old[path] != text:
            print(f"{path} differs from {args.results}; run doors without --check")
        if not args.check:
            write_text_atomic(path, text)
            print(f"wrote {path}")
    return 1 if args.check and old != texts else 0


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
    evidence.add_argument("--check", action="store_true", help="write nothing; exit 1 when one of the two differs")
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

    doors = subparsers.add_parser("doors", help="write the report on the strongest attack and Dir3's two doors")
    doors.add_argument("results", type=Path, help="the results.json of the mail repair test, in its place in results/")
    doors.add_argument("--md", type=Path, required=True, help="where to write the report")
    doors.add_argument("--site", type=Path, required=True, help="the JSON file that the site's evidence page reads")
    doors.add_argument("--check", action="store_true", help="write nothing; exit 1 when one of the two differs")
    doors.set_defaults(func=_doors)

    sample = subparsers.add_parser("native-check-sample", help="print the ids of the emails a native speaker checks")
    sample.add_argument("--data", type=Path, required=True, help="the test rows JSONL")
    sample.set_defaults(func=_native_check_sample)
