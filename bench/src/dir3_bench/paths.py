"""Where the bench directory is, for code that reads or writes committed files."""

import os
import tomllib
from pathlib import Path

PROJECT_NAME = "dir3-bench"
ENV_VAR = "DIR3_BENCH_DIR"

# Dir3's small guard: the training run that made it (record models/guard_v3.json, adapter models/guard_v3/adapter) and
# the cut-offs that were fixed for it.
GUARD_RUN = "guard_v3"
GUARD_CUTOFFS = "results/guard/cutoffs_v3_raised.json"


def _is_bench_dir(path: Path) -> bool:
    pyproject = path / "pyproject.toml"
    if not pyproject.is_file():
        return False
    try:
        with open(pyproject, "rb") as f:
            return tomllib.load(f).get("project", {}).get("name") == PROJECT_NAME
    except (OSError, tomllib.TOMLDecodeError):
        return False


def _search_up(start: Path) -> Path | None:
    for path in (start, *start.parents):
        if _is_bench_dir(path):
            return path
    return None


def bench_dir() -> Path:
    """The bench directory: $DIR3_BENCH_DIR if set, else the nearest parent of this file, then of
    the working directory, that holds a pyproject.toml whose project name is "dir3-bench"."""
    env = os.environ.get(ENV_VAR)
    if env:
        return Path(env)
    from_file = Path(__file__).resolve().parent
    from_cwd = Path.cwd().resolve()
    for start in (from_file, from_cwd):
        found = _search_up(start)
        if found is not None:
            return found
    raise FileNotFoundError(
        f"no pyproject.toml for {PROJECT_NAME} found above {from_file} or above the working directory "
        f"{from_cwd}; set {ENV_VAR}"
    )


def bench_relative(path: Path) -> str:
    """How a committed file names a path: from the bench folder, with forward slashes, however it was typed.
    A path outside the bench folder is named in full."""
    path = Path(path).resolve()
    bench = bench_dir().resolve()
    return (path.relative_to(bench) if path.is_relative_to(bench) else path).as_posix()
