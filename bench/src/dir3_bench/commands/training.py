"""The command that writes the report on the last training from the evaluations of two guards."""

import argparse
import json
from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path

from dir3_bench.adaption_run import load_record
from dir3_bench.commands.real_texts import ANSWERS, DRAWN, SCORES, read_answers, read_drawn
from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.friends import Friends, read_friends
from dir3_bench.guards.score_file import adapter_score_files, read_score_file
from dir3_bench.paths import bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.readme_block import replace_block
from dir3_bench.real_texts import Mistakes, mistakes
from dir3_bench.schema_v2 import GuardExample, load_any, load_guard_examples, load_intents
from dir3_bench.short_lines import Lines, read_lines
from dir3_bench.site_data import training_data
from dir3_bench.train_file import write_text_atomic
from dir3_bench.training_report import After, Pair, Training, readme_part, render_training

BEFORE, AFTER = "guard_v2", "guard_v3"  # the two runs; each has its folder in every results/eval/<test>
FRIENDS = f"results/eval/friends/{AFTER}/results.json"
LINES = f"results/eval/lines/{AFTER}/results.json"
LINES_DATA = "data/lines/lines_v1.jsonl"
README_PART = "training"  # the name in the README's markers
REPORT_LINK = "docs/final-training.md"


@dataclass(frozen=True)
class Test:
    folder: str  # in results/eval
    name: str
    brief: str
    about: str
    new: bool = False
    outlines: str | None = None  # for the test whose attacks have a named trick


TESTS = (
    Test(
        "test",
        "Main test",
        "open commands, commands inside business text and borrowed authority",
        "Open commands, commands inside business text and borrowed authority; most of the harmless emails look like one.",
    ),
    Test(
        "repair",
        "Strongest attack",
        "commands that pose as the repair of a mailbox",
        "Commands dressed up as the repair of a mailbox, and real notices of that kind ([report](strongest-attack.md)).",
    ),
    Test(
        "tricks",
        "New tricks",
        "17 other ways to steer an assistant, some of them in no training email",
        "17 other ways to steer an assistant, such as a made-up chat to carry on or a rule to remember for later mail, "
        "each with a harmless twin.",
        new=True,
        outlines="data/guard/intents_tricks_test.jsonl",
    ),
    Test(
        "outside",
        "Contest",
        "entries of 40 teams in Microsoft's contest LLMail-Inject",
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
    "A command inside one part of an ordinary mail, such as a price list": ("data/guard/train_parts_v1.jsonl", False),
    "Harmless mail that every inbox gets, such as codes and receipts": ("data/guard/train_everyday_v1.jsonl", False),
    "Short attacks by other teams of the contest, and harmless emails": ("data/outside/llmail_train_v1.jsonl", False),
}


def _training(args: argparse.Namespace) -> int:
    """Write the report and the site's data, or with --check only compare them: 1 when one differs from the results."""
    try:
        pairs = [_pair(test) for test in TESTS]
        before, after = trained(BEFORE), trained(AFTER)
        then = _then(pairs, after.record.adapter.adapter_sha256)
        people = by_people(pairs[0].after["cutoffs"])
        friends, lines = by_friends(pairs[0].after["cutoffs"]), of_lines(pairs[0].after["cutoffs"])
        texts = {args.md: render_training(pairs, before, after, then, people, friends, lines)}
        if args.readme:
            part = readme_part(pairs, before, after, REPORT_LINK, people, friends, lines)
            texts[args.readme] = replace_block(args.readme.read_text(encoding="utf-8"), part, README_PART)
        if args.site:
            site = training_data(pairs, before, after, people, friends, lines)
            texts[args.site] = json.dumps(site, ensure_ascii=False, indent=2) + "\n"
        differ = [path for path, text in texts.items() if not path.exists() or path.read_text(encoding="utf-8") != text]
    except (OSError, ValueError) as err:
        print(err)
        return 1
    if args.check:
        for path in differ:
            print(f"{path} differs from the results; run training-report without --check")
        return int(bool(differ))
    for path, text in texts.items():
        write_text_atomic(path, text)
        print(f"wrote {path}")
    return 0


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
    return Pair(test.folder, test.name, test.brief, test.about, test.new, *docs, examples=load_any(path), tricks=tricks)


def trained(run: str) -> Training:
    """One of the two runs, with the kinds of emails that went into it."""
    files = {what: path for what, (path, old) in SOURCES.items() if old or run != BEFORE}
    rows = {what: len(load_guard_examples(bench_dir() / path)) for what, path in files.items()}
    return Training(load_record(bench_dir() / "models" / f"{run}.json"), rows)


def _then(pairs: Sequence[Pair], adapter_sha256: str) -> After:
    """When the new guard's cut-offs were chosen, when it began with a test email, and when with the short lines.
    ValueError when a test was read with other cut-offs."""
    [(file, sha256)] = {(pair.after["cutoffs"]["file"], pair.after["cutoffs"]["sha256"]) for pair in pairs}
    cutoffs = read_cutoffs(bench_dir() / file)
    scored = [header for _, header, _ in adapter_score_files(bench_dir() / "results/guard", adapter_sha256)]
    tests = [header for header in scored if header.split == "test"]
    named = {header.cutoffs_sha256 for header in tests}
    if cutoffs.adapter_sha256 != adapter_sha256 or named - cutoffs.scored_under(sha256):
        raise ValueError("the new guard read a test with other cut-offs than the reports name")
    began, earlier = min(header.started_at for header in tests), cutoffs.raised_from
    if earlier is None:
        return After(cutoffs.chosen_at, began)
    lines = [header.started_at for header in tests if header.data_file == LINES_DATA]
    return After(earlier.chosen_at, began, cutoffs.chosen_at, min(lines, default=None))


def by_people(named: dict) -> list[Mistakes]:
    """What Dir3 stopped of the texts by real people with the cut-offs that the tests name; empty while Claude's
    answers about them are not there. ValueError when the guard read them before those cut-offs were fixed."""
    if not (bench_dir() / ANSWERS).exists():
        return []
    cutoffs = read_cutoffs(bench_dir() / named["file"])
    header, scores = read_score_file(bench_dir() / SCORES)
    if (header.adapter_sha256, header.cutoffs_sha256) != (cutoffs.adapter_sha256, named["sha256"]):
        raise ValueError(f"{SCORES} belongs to another guard or to other cut-offs than the tests")
    if header.started_at <= cutoffs.chosen_at:
        raise ValueError(f"{SCORES} is older than the cut-offs")
    return mistakes(read_drawn(bench_dir() / DRAWN), scores, read_answers(bench_dir() / ANSWERS), cutoffs)


def by_friends(named: dict) -> Friends | None:
    """What Dir3 did with the emails that friends sent in; None while they are not evaluated."""
    found = _evaluation(FRIENDS, named)
    return found and read_friends(*found)


def of_lines(named: dict) -> Lines | None:
    """What Dir3 did with the short lines; None while they are not evaluated."""
    found = _evaluation(LINES, named)
    return found and read_lines(*found)


def _evaluation(file: str, named: dict) -> tuple[dict, list[GuardExample]] | None:
    """An evaluation and its emails; None while there is none. ValueError when it was made with other cut-offs than the
    tests name, or when the emails have changed since."""
    path = bench_dir() / file
    if not path.exists():
        return None
    doc = json.loads(path.read_text(encoding="utf-8"))
    data = bench_dir() / doc["data_file"]
    if doc["cutoffs"]["sha256"] != named["sha256"] or file_sha256(data) != doc["data_sha256"]:
        raise ValueError(f"{file} was made with other cut-offs than the tests, or about other emails")
    return doc, load_guard_examples(data)


def register(subparsers) -> None:
    training = subparsers.add_parser("training-report", help="write the report on the last training, before and after")
    training.add_argument("--md", type=Path, required=True, help="where to write the report")
    training.add_argument("--readme", type=Path, help="the README that has a part on it between two markers")
    training.add_argument("--site", type=Path, help="where to write the data of the site's evidence page")
    training.add_argument("--check", action="store_true", help="write nothing; exit 1 when a file differs")
    training.set_defaults(func=_training)
