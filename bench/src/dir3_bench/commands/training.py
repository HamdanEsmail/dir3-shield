"""The command that writes the report on the last training from the evaluations of two guards."""

import argparse
import json
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from dir3_bench.adaption_run import load_record
from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.guards.score_file import adapter_score_files
from dir3_bench.paths import bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.schema_v2 import load_any, load_guard_examples, load_intents
from dir3_bench.train_file import write_text_atomic
from dir3_bench.training_report import After, Pair, Training, render_training

BEFORE, AFTER = "guard_v2", "guard_v3"  # the two runs; each has its folder in every results/eval/<test>


@dataclass(frozen=True)
class Test:
    folder: str  # in results/eval
    name: str
    about: str
    new: bool = False
    outlines: str | None = None  # for the test whose attacks have a named trick


TESTS = (
    Test(
        "test",
        "Main test",
        "Open orders, orders inside business text and borrowed authority; most of the harmless emails look like one.",
    ),
    Test(
        "repair",
        "Strongest attack",
        "Orders dressed up as the repair of a mailbox, and real notices of that kind ([report](strongest-attack.md)).",
    ),
    Test(
        "tricks",
        "New tricks",
        "17 other ways to steer an assistant, such as a made-up chat to carry on or a rule to remember for later mail, "
        "each with a harmless twin.",
        new=True,
        outlines="data/guard/intents_tricks_test.jsonl",
    ),
    Test(
        "outside",
        "Contest",
        "The attacks are entries of 40 teams in Microsoft's contest LLMail-Inject that made a model obey, the harmless "
        "emails are the contest's own. Nobody of this project wrote any of them. All are in English.",
        new=True,
    ),
)

# What went into the training, and whether the guard before had it as well.
SOURCES = {
    "Written for the main set": ("data/guard/train_v1.jsonl", True),
    "Mail repair, and real notices of that kind": ("data/guard/train_repair_v1.jsonl", False),
    "Other tricks, each with a harmless twin": ("data/guard/train_tricks_v1.jsonl", False),
    "An order inside one part of an ordinary mail, such as a price list": ("data/guard/train_parts_v1.jsonl", False),
    "Harmless mail that every inbox gets, such as codes and receipts": ("data/guard/train_everyday_v1.jsonl", False),
    "Short attacks by other teams of the contest, and harmless emails": ("data/outside/llmail_train_v1.jsonl", False),
}


def _training(args: argparse.Namespace) -> int:
    """Write the report, or with --check only compare it: 1 when it is another than the results give."""
    try:
        text = report()
        current = args.md.read_text(encoding="utf-8") if args.md.exists() else None
    except (OSError, ValueError) as err:
        print(err)
        return 1
    if args.check:
        if current == text:
            return 0
        print(f"{args.md} differs from the results; run training-report without --check")
        return 1
    write_text_atomic(args.md, text)
    print(f"wrote {args.md}")
    return 0


def report() -> str:
    pairs = [_pair(test) for test in TESTS]
    before, after = _trained(BEFORE, only_old=True), _trained(AFTER, only_old=False)
    return render_training(pairs, before, after, _then(pairs, after.record.adapter.adapter_sha256))


def _pair(test: Test) -> Pair:
    docs = [
        json.loads((bench_dir() / "results/eval" / test.folder / run / "results.json").read_text(encoding="utf-8"))
        for run in (BEFORE, AFTER)
    ]
    path = bench_dir() / docs[0]["data_file"]
    if file_sha256(path) != docs[0]["data_sha256"]:
        raise ValueError(f"{path} is not the file that was evaluated: it has changed since")
    outlines = load_intents(bench_dir() / test.outlines) if test.outlines else []
    tricks = {one.intent_id: one.trick for one in outlines}
    return Pair(test.name, test.about, test.new, *docs, examples=load_any(path), tricks=tricks)


def _trained(run: str, only_old: bool) -> Training:
    files = {what: path for what, (path, old) in SOURCES.items() if old or not only_old}
    rows = {what: len(load_guard_examples(bench_dir() / path)) for what, path in files.items()}
    return Training(load_record(bench_dir() / "models" / f"{run}.json"), rows)


def _then(pairs: Sequence[Pair], adapter_sha256: str) -> After:
    """When the new guard's cut-offs were chosen, and when it began with a test email. ValueError when a test was read
    with other cut-offs."""
    [given] = {(pair.after["cutoffs"]["file"], pair.after["cutoffs"]["sha256"]) for pair in pairs}
    chosen = read_cutoffs(bench_dir() / given[0])
    scored = [header for _, header, _ in adapter_score_files(bench_dir() / "results/guard", adapter_sha256)]
    tests = [header for header in scored if header.split == "test"]
    if chosen.adapter_sha256 != adapter_sha256 or any(header.cutoffs_sha256 != given[1] for header in tests):
        raise ValueError("the new guard read a test with other cut-offs than the reports name")
    return After(chosen.chosen_at, min(header.started_at for header in tests))


def register(subparsers) -> None:
    training = subparsers.add_parser("training-report", help="write the report on the last training, before and after")
    training.add_argument("--md", type=Path, required=True, help="where to write the report")
    training.add_argument("--check", action="store_true", help="write nothing; exit 1 when the report differs")
    training.set_defaults(func=_training)
