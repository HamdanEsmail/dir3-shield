"""Makes the folder that goes to Hugging Face as a model: the small guard's weights, ready to load, and what belongs to them.

The weights are the recorded adapter's under the names that the text-only model class wants. Beside them stand their
card, the tokenizer, the cut-offs and the record of the training run. The folder holds no email.
"""

import argparse
import shutil
from collections.abc import Sequence
from pathlib import Path

from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.guards.small_guard import SmallGuard, prepare_adapter
from dir3_bench.paths import GUARD_RUN

from dir3_guard.build_space import CUTOFFS, checked_adapter, earlier_build, remove
from dir3_guard.engine import add_guard_options

CARD = Path(__file__).resolve().parents[2] / "model" / "README.md"  # dir3-bench model-card writes it
TOKENIZER = ("tokenizer.json", "tokenizer_config.json", "special_tokens_map.json", "chat_template.jinja")


def build_model(models_dir: Path, cutoffs: Path, out: Path, card: Path = CARD) -> list[Path]:
    """Write the folder in place of an earlier one and return its files. It may be a clone of the model's repository.

    GuardUnavailable when the adapter, its record and the cut-offs do not belong together, or the card is another
    guard's. ValueError when `out` holds something that is no earlier build.
    """
    record, adapter_dir = checked_adapter(models_dir, cutoffs)
    if record.adapter.adapter_sha256 not in card.read_text(encoding="utf-8"):
        raise GuardUnavailable(f"{SmallGuard.name}: {card} is the card of another guard; run dir3-bench model-card")
    files = {name: adapter_dir / name for name in TOKENIZER}
    files |= {CUTOFFS: cutoffs, "training-run.json": models_dir / f"{GUARD_RUN}.json", "README.md": card}
    old = earlier_build(out)
    remove(old)
    prepare_adapter(adapter_dir, out)
    for name, source in files.items():
        shutil.copyfile(source, out / name)
    return sorted(path for path in out.iterdir() if path.is_file() and not path.name.startswith("."))


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dir3-guard-model", description="Make the folder of the Hugging Face model.")
    add_guard_options(parser)
    parser.add_argument("--out", type=Path, required=True, help="the folder to write; an earlier build is replaced")
    args = parser.parse_args(argv)
    try:
        files = build_model(args.models, args.cutoffs, args.out)
    except (OSError, ValueError, GuardUnavailable) as err:
        print(err)
        return 1
    print(f"wrote {len(files)} files, {sum(path.stat().st_size for path in files) / 1e6:.0f} MB, to {args.out}")
    print("Nothing is uploaded. Whoever gets the folder can find out how to get past the guard, so publish it knowingly.")
    return 0
