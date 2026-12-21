from pathlib import Path

from dir3_bench.cli import main
from dir3_bench.schema import Example


def _write(path: Path, rows: list[Example]) -> Path:
    path.write_text("".join(ex.model_dump_json() + "\n" for ex in rows), encoding="utf-8", newline="")
    return path


def test_validate_valid_set_prints_ok(tmp_path, make_set, capsys):
    path = _write(tmp_path / "probe.jsonl", make_set())
    code = main(["validate", str(path)])
    assert (code, capsys.readouterr().out) == (0, "OK 150 examples\n")


def test_validate_broken_set_prints_problem(tmp_path, make_set, capsys):
    path = _write(tmp_path / "probe.jsonl", make_set()[:-1])
    code = main(["validate", str(path)])
    out = capsys.readouterr().out
    assert code == 1 and "150" in out and "OK" not in out
