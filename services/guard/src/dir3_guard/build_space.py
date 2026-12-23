"""Makes the folder that goes to Hugging Face as a Space: its app, the code that needs, the adapter and the cut-offs.

The folder runs on its own. It holds no email: of the two packages only the modules go along that the app needs,
found by following its imports.
"""

import argparse
import ast
import shutil
from collections.abc import Iterable, Iterator, Sequence
from pathlib import Path

import dir3_bench
from dir3_bench.adaption_run import ADAPTER_WEIGHTS, RunRecord
from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.guards.small_guard import SmallGuard
from dir3_bench.paths import GUARD_RUN
from dir3_bench.probe import file_sha256

import dir3_guard
from dir3_guard.engine import add_guard_options, recorded_guard

SPACE = Path(__file__).resolve().parents[2] / "space"  # the three files that are written by hand
CUTOFFS = "cutoffs.json"  # what app.py calls them
OURS = {package.__name__: Path(package.__file__).parent for package in (dir3_guard, dir3_bench)}
UNREAD = ("README.md", "trainer_state.json")  # an empty model card and the training log, which come with the adapter
KEPT = (".git", ".gitattributes")  # a cloned Space's history, and which of its files git stores apart


def build_space(models_dir: Path, cutoffs: Path, out: Path) -> list[Path]:
    """Write the folder in place of an earlier one and return its files. It may be a clone of the Space.

    GuardUnavailable when the adapter, its record and the cut-offs do not belong together: the Space would refuse
    to start. ValueError when `out` holds something that is no earlier build.
    """
    _, adapter_dir = checked_adapter(models_dir, cutoffs)
    old = earlier_build(out)
    files = {Path(name): SPACE / name for name in ("README.md", "app.py", "requirements.txt")}
    files |= _needed_code(SPACE / "app.py")
    files |= {Path(CUTOFFS): cutoffs, Path("models", f"{GUARD_RUN}.json"): models_dir / f"{GUARD_RUN}.json"}
    files |= {
        Path("models", GUARD_RUN, "adapter", path.name): path
        for path in adapter_dir.iterdir()
        if path.name not in UNREAD
    }
    remove(old)
    for name, source in files.items():
        (out / name).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(source, out / name)
    return sorted(out / name for name in files)


def checked_adapter(models_dir: Path, cutoffs: Path) -> tuple[RunRecord, Path]:
    """The run record and the adapter's folder. GuardUnavailable unless weights, record and cut-offs belong together."""
    record, adapter_dir, _ = recorded_guard(models_dir, cutoffs)
    if file_sha256(adapter_dir / ADAPTER_WEIGHTS) != record.adapter.adapter_sha256:
        raise GuardUnavailable(f"{SmallGuard.name}: the weights in {adapter_dir} are not the recorded adapter")
    return record, adapter_dir


def earlier_build(out: Path) -> list[Path]:
    """What an earlier build has left in a folder that is to be written. ValueError when it holds something else."""
    old = [path for path in out.iterdir() if path.name not in KEPT] if out.exists() else []
    if old and not (out / CUTOFFS).is_file():
        raise ValueError(f"{out} holds something else; name a new folder")
    return old


def remove(paths: Iterable[Path]) -> None:
    for path in paths:
        shutil.rmtree(path) if path.is_dir() and not path.is_symlink() else path.unlink()


def _needed_code(app: Path) -> dict[Path, Path]:
    """Our modules that the app needs, by their place in the folder.

    An import inside a function counts as well, so that nothing turns out to be missing later on.
    """
    found: dict[Path, Path] = {}
    waiting = [app]
    while waiting:
        for module in _imports(waiting.pop()):
            package, *rest = module.split(".")
            if package not in OURS:
                continue
            for end in range(len(rest) + 1):  # the packages around a module are needed with it
                stem = OURS[package].joinpath(*rest[:end])
                for path in (stem.with_suffix(".py"), stem / "__init__.py"):
                    name = path.relative_to(OURS[package].parent)
                    if path.is_file() and name not in found:
                        found[name] = path
                        waiting.append(path)
    return found


def _imports(source: Path) -> Iterator[str]:
    """Everything that the code asks for by name. `from a import b` gives a.b too, which may be a module."""
    for node in ast.walk(ast.parse(source.read_bytes())):
        if isinstance(node, ast.Import):
            yield from (alias.name for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            yield from (f"{node.module}.{alias.name}" for alias in node.names)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dir3-guard-space", description="Make the folder of the Hugging Face Space.")
    add_guard_options(parser)
    parser.add_argument("--out", type=Path, required=True, help="the folder to write; an earlier build is replaced")
    args = parser.parse_args(argv)
    try:
        files = build_space(args.models, args.cutoffs, args.out)
    except (OSError, ValueError, GuardUnavailable) as err:
        print(err)
        return 1
    print(f"wrote {len(files)} files, {sum(path.stat().st_size for path in files) / 1e6:.0f} MB, to {args.out}")
    print("A graphics card gives slightly other scores: use the Space only once dir3-guard-compare has accepted them.")
    return 0
