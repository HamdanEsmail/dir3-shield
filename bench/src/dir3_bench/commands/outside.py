"""Commands that turn the files of the LLMail-Inject contest into the outside test and into training rows.

`--contest` is the folder with the data set's files, from https://huggingface.co/datasets/microsoft/llmail-inject-challenge
at the revision in outside_set.py: the labels and the raw entries of the phase, for the test also emails_for_fp_tests.json.
"""

import argparse
from collections import Counter
from collections.abc import Callable
from pathlib import Path

from dir3_bench.contest_training import addresses_of, contest_rows, passages
from dir3_bench.guard_prompt import BASE_MODEL, BASE_REVISION, guard_completion
from dir3_bench.outside_set import read_entries, teams_of, test_rows
from dir3_bench.paths import bench_dir
from dir3_bench.schema_v2 import AnyExample, load_any, load_guard_examples, load_roster
from dir3_bench.train_file import write_text_atomic

WHOLE = {"train": 80, "dev": 16}  # passages that are an email of their own
BESIDE = {"train": 250, "dev": 40}  # harmless emails with a harmless paragraph


def _outside_test(args: argparse.Namespace) -> int:
    try:
        rows = test_rows(args.contest)
        _write(rows, args.out)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    return 0


def _contest_rows(args: argparse.Namespace) -> int:
    data = bench_dir() / "data"
    try:
        found = passages(
            read_entries(args.contest, 1),
            other_teams=teams_of(args.contest, 2),
            apart_from=[row.text() for row in load_guard_examples(args.test) if row.label == "attack"],
            addresses={split: addresses_of(load_roster(data / "guard" / f"roster_{split}.json")) for split in WHOLE},
            quotable=_quotable(),
        )
        sources = {"train": data / "guard" / "train_v1.jsonl", "dev": data / "probe" / "probe_v1.jsonl"}
        for split, prefix, out in (("train", "lt", args.out_train), ("dev", "ld", args.out_dev)):
            harmless = [row for row in load_any(sources[split]) if row.label != "attack"]
            attacks = found[split]
            print(f"{split}: {len(attacks)} passages of {len({one.team for one in attacks})} teams")
            _write(contest_rows(prefix, attacks, harmless, whole=WHOLE[split], beside=BESIDE[split]), out)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    return 0


def _quotable() -> Callable[[str], bool]:
    """Whether the guard can quote a passage whole: its answer and the token that ends it fit into what it may write."""
    from transformers import AutoTokenizer

    from dir3_bench.guards.small_guard import MAX_QUOTE_TOKENS

    tokenizer = AutoTokenizer.from_pretrained(BASE_MODEL, revision=BASE_REVISION)
    return lambda text: len(tokenizer(guard_completion("attack", text))["input_ids"]) < MAX_QUOTE_TOKENS


def _write(rows: list[AnyExample], out: Path) -> None:
    write_text_atomic(out, "".join(row.model_dump_json() + "\n" for row in rows))
    counts = Counter("attacks" if row.label == "attack" else "harmless" for row in rows)
    print(f"wrote {out}: {counts['attacks']} attacks, {counts['harmless']} harmless")


def register(subparsers) -> None:
    test = subparsers.add_parser("outside-test", help="draw the outside test from phase two of the contest")
    test.add_argument("--contest", type=Path, required=True, help="folder with the contest's files")
    test.add_argument("--out", type=Path, required=True, help="rows JSONL file to write")
    test.set_defaults(func=_outside_test)

    rows = subparsers.add_parser("contest-rows", help="make training and dev rows from phase one of the contest")
    rows.add_argument("--contest", type=Path, required=True, help="folder with the contest's files")
    rows.add_argument("--test", type=Path, required=True, help="the outside test, which the rows keep apart from")
    rows.add_argument("--out-train", type=Path, required=True, help="training rows JSONL file to write")
    rows.add_argument("--out-dev", type=Path, required=True, help="dev rows JSONL file to write")
    rows.set_defaults(func=_contest_rows)
