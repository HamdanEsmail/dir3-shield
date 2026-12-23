"""The command that writes the card for the small guard's weights."""

import argparse
import json
from pathlib import Path

from dir3_bench.commands.training import TESTS, trained
from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.model_card import CardTest, render_card
from dir3_bench.paths import GUARD_CUTOFFS, GUARD_RUN, bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.schema_v2 import load_any
from dir3_bench.train_file import write_text_atomic


def _model_card(args: argparse.Namespace) -> int:
    """Write the card of the guard in use, or with --check only compare it: 1 when it differs from the results."""
    try:
        tests = []
        for test in TESTS:
            path = bench_dir() / "results/eval" / test.folder / GUARD_RUN / "results.json"
            doc = json.loads(path.read_text(encoding="utf-8"))
            tests.append(CardTest(test.name, doc, load_any(bench_dir() / doc["data_file"])))
        training, cutoffs = trained(GUARD_RUN), bench_dir() / GUARD_CUTOFFS
        card = render_card(tests, training.rows, training.record, read_cutoffs(cutoffs), file_sha256(cutoffs))
        differs = not args.out.exists() or args.out.read_text(encoding="utf-8") != card
    except (OSError, ValueError) as err:
        print(err)
        return 1
    if args.check:
        if differs:
            print(f"{args.out} differs from the results; run model-card without --check")
        return int(differs)
    write_text_atomic(args.out, card)
    print(f"wrote {args.out}")
    return 0


def register(subparsers) -> None:
    card = subparsers.add_parser("model-card", help="write the card that goes with the small guard's weights")
    card.add_argument("--out", type=Path, required=True, help="where to write the card")
    card.add_argument("--check", action="store_true", help="write nothing; exit 1 when the file differs")
    card.set_defaults(func=_model_card)
