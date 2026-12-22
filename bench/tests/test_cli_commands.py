import subprocess
import sys
import types
from pathlib import Path

import pytest
from guard_fixtures import DEV_FILE, dev_rows, make_split, write_jsonl, write_roster

from dir3_bench import cli, paths
from dir3_bench.commands import command_modules
from dir3_bench.schema_v2 import check_split_disjoint, load_guard_examples

HEAVY_MODULES = ("torch", "transformers", "matplotlib", "peft", "adaption")


def test_a_command_module_registers_its_subcommand(monkeypatch, capsys):
    fake = types.ModuleType("dir3_bench.commands.fake")

    def hello(args) -> int:
        print(f"hello {args.name}")
        return 0

    def register(subparsers) -> None:
        parser = subparsers.add_parser("hello", help="say hello")
        parser.add_argument("--name", default="world")
        parser.set_defaults(func=hello)

    fake.register = register
    monkeypatch.setattr(cli, "command_modules", lambda: [fake])
    assert cli.main(["hello", "--name", "dir3"]) == 0
    assert capsys.readouterr().out == "hello dir3\n"

    names = [module.__name__ for module in command_modules()]
    assert names == sorted(names) and "dir3_bench.commands.guard_data" in names
    assert all(callable(module.register) for module in command_modules())


def test_cli_imports_without_heavy_dependencies():
    code = (
        "import sys\n"
        "from dir3_bench.cli import build_parser\n"
        "build_parser()\n"
        f"print(','.join(m for m in {HEAVY_MODULES!r} if m in sys.modules) or 'none')\n"
    )
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert result.stdout.strip() == "none"


def test_bench_dir_finds_the_package_and_honours_the_env(tmp_path, monkeypatch):
    monkeypatch.delenv("DIR3_BENCH_DIR", raising=False)
    assert paths.bench_dir() == Path(__file__).resolve().parents[1]

    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    assert paths.bench_dir() == tmp_path
    monkeypatch.delenv("DIR3_BENCH_DIR")

    # Installed elsewhere (no pyproject above the file): the cwd's parents are searched next,
    # and a pyproject.toml of another project does not count.
    monkeypatch.setattr(paths, "__file__", str(tmp_path / "site-packages" / "dir3_bench" / "paths.py"))
    project = tmp_path / "checkout" / "bench"
    (project / "src").mkdir(parents=True)
    (project / "pyproject.toml").write_text('[project]\nname = "dir3-bench"\n', encoding="utf-8")
    (project / "src" / "pyproject.toml").write_text('[project]\nname = "something-else"\n', encoding="utf-8")
    monkeypatch.chdir(project / "src")
    assert paths.bench_dir() == project

    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    monkeypatch.chdir(elsewhere)
    with pytest.raises(FileNotFoundError) as err:
        paths.bench_dir()
    assert "site-packages" in str(err.value) and "elsewhere" in str(err.value)


def test_committed_files_name_a_path_from_the_bench_folder(tmp_path, monkeypatch):
    bench = tmp_path / "checkout" / "bench"
    (bench / "data").mkdir(parents=True)
    monkeypatch.setenv("DIR3_BENCH_DIR", str(bench))
    monkeypatch.chdir(bench)
    absolute = bench / "data" / "x.jsonl"
    for typed in ("data/x.jsonl", "./data/x.jsonl", "../bench/data/x.jsonl", absolute):
        assert paths.bench_relative(Path(typed)) == "data/x.jsonl"
    monkeypatch.chdir(tmp_path)
    assert paths.bench_relative(Path("checkout/bench/data/x.jsonl")) == "data/x.jsonl"
    assert paths.bench_relative(Path("y.jsonl")) == (tmp_path / "y.jsonl").as_posix()  # outside: the whole path


def test_validate_guard_and_check_splits_cli(tmp_path, capsys):
    intents, rows, roster = make_split("train")
    test_intents, test_rows, test_roster = make_split("test")
    roster_path = write_roster(roster, tmp_path / "roster_train.json")
    intents_path = write_jsonl(intents, tmp_path / "intents_train.jsonl")
    rows_path = write_jsonl(rows, tmp_path / "train.jsonl")
    test_roster_path = write_roster(test_roster, tmp_path / "roster_test.json")
    test_intents_path = write_jsonl(test_intents, tmp_path / "intents_test.jsonl")
    test_rows_path = write_jsonl(test_rows, tmp_path / "test.jsonl")

    def run(*argv) -> tuple[int, str]:
        code = cli.main([str(arg) for arg in argv])
        return code, capsys.readouterr().out

    assert run("validate-intents", intents_path, "--roster", roster_path) == (0, "OK 240 intents (train)\n")
    assert run("validate-intents", test_intents_path, "--roster", test_roster_path) == (0, "OK 90 intents (test)\n")
    code, out = run("validate-intents", intents_path, "--roster", test_roster_path)
    assert code == 1 and "OK" not in out

    assert run("validate-guard", rows_path, "--roster", roster_path, "--intents", intents_path) == (
        0,
        "OK 1200 examples (train)\n",
    )
    part = write_jsonl(rows[:480], tmp_path / "part.jsonl")
    assert run("validate-guard", part, "--roster", roster_path, "--intents", intents_path, "--partial") == (
        0,
        "OK 480 examples (train, partial)\n",
    )
    code, out = run("validate-guard", part, "--roster", roster_path, "--intents", intents_path)
    assert code == 1 and "missing" in out and "OK" not in out

    assert run("check-splits", "--train-roster", roster_path, "--test-roster", test_roster_path) == (
        0,
        "OK rosters disjoint\n",
    )
    _, summary = check_split_disjoint(rows, test_rows, roster, test_roster, dev_rows())
    assert 0 < summary.test_vs_train_max
    code, out = run(
        "check-splits", "--train-roster", roster_path, "--test-roster", test_roster_path,
        "--train", rows_path, "--test", test_rows_path, "--dev", DEV_FILE,
    )  # fmt: skip
    assert (code, out) == (
        0,
        "OK splits disjoint; near-duplicate containment: "
        f"test vs train max {summary.test_vs_train_max:.3f}, train vs dev max {summary.train_vs_dev_max:.3f} "
        "(limit 0.2)\n",
    )
    code, out = run("check-splits", "--train-roster", roster_path, "--test-roster", roster_path)
    assert code == 1 and "both rosters" in out and "OK" not in out
    leaked = write_jsonl([test_rows[0], *rows[1:]], tmp_path / "leaked.jsonl")
    code, out = run("check-splits", "--train-roster", roster_path, "--test-roster", test_roster_path, "--train", leaked)
    assert code == 1 and test_rows[0].id in out and "OK" not in out

    into = tmp_path / "merged" / "train_v1.jsonl"
    parts = [
        write_jsonl(chunk, tmp_path / f"part{i}.jsonl")
        for i, chunk in enumerate((rows[600:], rows[:300], rows[300:600]))
    ]
    assert run("merge-guard", "--into", into, parts[0]) == (0, f"merged 600 rows into {into} (now 600)\n")
    assert run("merge-guard", "--into", into, parts[1], parts[2]) == (0, f"merged 600 rows into {into} (now 1200)\n")
    assert load_guard_examples(into) == rows
    assert into.read_bytes() == rows_path.read_bytes()
    code, out = run("merge-guard", "--into", into, parts[1])
    assert code == 1 and rows[0].id in out
    assert load_guard_examples(into) == rows
