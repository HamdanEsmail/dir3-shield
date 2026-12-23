"""The folder that goes to Hugging Face: it runs on its own, and holds no email and no key."""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
from dir3_bench.adaption_run import save_record
from dir3_bench.guard_prompt import BASE_MODEL, BASE_REVISION
from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.paths import GUARD_CUTOFFS, GUARD_RUN, bench_dir
from gate_files import GateFiles
from tiny_lm import tiny_qwen2

from dir3_guard import build_space as command
from dir3_guard.build_space import _needed_code, build_space

HERE = Path(__file__).resolve().parent
BENCH_TESTS = HERE.parents[2] / "bench" / "tests"
EMAIL = "فاتورة\n\nHello Mona, the invoice is attached."  # "Invoice"

# What Hugging Face puts beside requirements.txt, and what is asked for only by code that the Space never reaches:
# questions to Claude, and unpacking the adapter's download.
GIVEN, UNUSED = {"gradio", "spaces"}, {"anthropic", "zstandard"}


@pytest.fixture
def source(tmp_path):
    """(models folder, cut-offs file, the adapter's hash): the tiny adapter in the bench folder's layout."""
    tiny = tiny_qwen2(tmp_path / "models")
    (tiny.adapter_dir / "tokenizer.json").write_text("{}", encoding="utf-8")
    (tiny.adapter_dir / "trainer_state.json").write_text("{}", encoding="utf-8")
    save_record(tiny.record, tmp_path / "models" / f"{GUARD_RUN}.json")
    adapter = tiny.record.adapter.adapter_sha256
    return tmp_path / "models", GateFiles(tmp_path).write_cutoffs(0.0, 0.8, adapter=adapter), adapter


def test_space_folder_is_complete_and_holds_no_data(source, tmp_path):
    models, cutoffs, _ = source
    out = tmp_path / "space"
    files = build_space(models, cutoffs, out)
    assert sorted(files) == sorted(path for path in out.rglob("*") if path.is_file())
    names = {path.relative_to(out).as_posix() for path in files}
    kept = {name for name in names if not name.startswith(("dir3_bench/", "dir3_guard/"))}
    assert kept == {
        "README.md",
        "app.py",
        "cutoffs.json",
        f"models/{GUARD_RUN}.json",
        f"models/{GUARD_RUN}/adapter/adapter_config.json",
        f"models/{GUARD_RUN}/adapter/adapter_model.safetensors",
        f"models/{GUARD_RUN}/adapter/tokenizer.json",
        "requirements.txt",
    }
    code = {name: (out / name).read_text(encoding="utf-8") for name in names if name.endswith(".py")}
    assert names - kept == code.keys() - {"app.py"}  # nothing but code, and only what the guard needs
    assert "dir3_bench/guard_writer.py" not in names and "dir3_guard/app.py" not in names

    # Every module of ours that any of the code asks for is there, even one that a function asks for late.
    asked = {
        name for text in code.values() for name in re.findall(r"^ *(?:from|import) (dir3_[\w.]+)", text, re.MULTILINE)
    }
    assert asked and not [name for name in asked if not {f"{stem(name)}.py", f"{stem(name)}/__init__.py"} & names]
    # Every other package is Python's own, or one that the Space installs.
    wanted = {name for text in code.values() for name in re.findall(r"^ *(?:from|import) (\w+)", text, re.MULTILINE)}
    wanted -= sys.stdlib_module_names | GIVEN | UNUSED | {"dir3_bench", "dir3_guard"}
    lines = (out / "requirements.txt").read_text(encoding="utf-8").splitlines()
    installed = {re.split("[=<>]", line)[0] for line in lines if line and not line.startswith("#")}
    assert "torch" in wanted and wanted <= installed

    for path in files:  # a key of Hugging Face is hf_ and 34 letters; the module hf_classifier is none
        assert not re.search(rb"hf_[A-Za-z0-9]{20}|sk-ant-", path.read_bytes()), path


def stem(module: str) -> str:
    return module.replace(".", "/")


def test_a_module_that_is_imported_by_its_package_goes_along(tmp_path):
    app = tmp_path / "app.py"
    app.write_text("def late():\n    from dir3_bench import metrics\n", encoding="utf-8")
    names = {name.as_posix() for name in _needed_code(app)}
    assert names >= {"dir3_bench/__init__.py", "dir3_bench/metrics.py", "dir3_bench/schema.py"}


def test_spaces_comes_before_anything_that_loads_torch():
    """Until a card is given out it stands in for one, and for that it must be there before torch is."""
    app = (HERE.parent / "space" / "app.py").read_text(encoding="utf-8")
    modules = re.findall(r"^(?:import|from) ([\w.]+)", app, re.MULTILINE)
    assert modules[: modules.index("spaces")] == ["copy", "functools", "pathlib", "gradio"]


def test_the_space_gets_the_base_model_that_the_adapter_was_trained_on():
    """Hugging Face downloads it while it builds the Space, so that no visitor waits for it."""
    settings = (HERE.parent / "space" / "README.md").read_text(encoding="utf-8").split("---\n")[1]
    [line] = [line.split() for line in settings.splitlines() if line.startswith(f"  - {BASE_MODEL} ")]
    assert line[-1] == BASE_REVISION


def test_the_folder_answers_on_its_own(source, tmp_path):
    models, cutoffs, adapter = source
    out = tmp_path / "space"
    build_space(models, cutoffs, out)
    program = [sys.executable, str(HERE / "run_space.py"), str(out), str(BENCH_TESTS), EMAIL]
    ran = subprocess.run(program, capture_output=True, encoding="utf-8", timeout=120, cwd=out, check=False)
    assert ran.returncode == 0, ran.stderr
    done = json.loads(ran.stdout.splitlines()[-1])
    assert done["modules"] and all(Path(file).is_relative_to(out) for file in done["modules"])
    assert done["moved_to"] == ["cuda"]
    # The name is part of the address that the site calls. A flag button would write the text to a file, and a link for
    # sharing, which Hugging Face adds unless told not to, would show it to anyone.
    wanted = {"api_name": "check", "flagging_mode": "never", "deep_link": False, "analytics_enabled": False}
    assert done["interface"].items() >= wanted.items()
    assert done["queue"] == {"max_size": 8}  # nobody waits behind a stranger's sixty texts
    # The browser keeps no list of texts, the program forgets them soon, and nobody can upload a file worth its name.
    assert done["launch"] == [{"run_history": False, "state_session_capacity": 8, "max_file_size": "1kb"}]
    assert 0 < done["answer"]["score"] < 1
    assert (done["answer"]["engine"], done["answer"]["adapter_sha256"]) == ("zerogpu", adapter)
    # A text that cannot be answered is refused before it costs any time on the graphics card.
    assert done["refused"] == [0, 20_001, "None", "7", "['a text']"]
    # Many texts in one go, for the comparison: the same scores, no quotes, and one card for all of them.
    assert done["apis"] == ["scores"]
    [first, second] = done["scores"]
    assert first == {**done["answer"], "quote": None, "detail": "", "quote_ms": None, "score_ms": first["score_ms"]}
    assert first["score"] != second["score"]
    assert done["refused_lists"] == 5 and done["gpu"] == [15, 60]


def test_the_answer_leaves_the_card_before_its_time_is_over():
    """Hugging Face stops the program when the card's time is over, and then even the score would be lost."""
    app = (HERE.parent / "space" / "app.py").read_text(encoding="utf-8")
    [card] = re.findall(r"@spaces.GPU\(duration=(\d+)\)\ndef check_on_card", app)
    [text] = re.findall(r"answer\(guard, info, text, seconds=(\d+)\)", app)
    assert int(text) <= int(card) - 3


def test_a_second_build_leaves_nothing_of_the_one_before(source, tmp_path):
    models, cutoffs, _ = source
    out = tmp_path / "space"
    first = build_space(models, cutoffs, out)
    (out / "models" / "old.txt").write_text("old", encoding="utf-8")
    assert build_space(models, cutoffs, out) == first and not (out / "models" / "old.txt").exists()


def test_a_build_into_the_cloned_space_keeps_its_history(source, tmp_path):
    models, cutoffs, _ = source
    out = tmp_path / "space"
    first = build_space(models, cutoffs, out)
    (out / ".git").mkdir()
    (out / ".git" / "HEAD").write_text("ref: refs/heads/main", encoding="utf-8")
    assert build_space(models, cutoffs, out) == first
    assert (out / ".git" / "HEAD").read_text(encoding="utf-8") == "ref: refs/heads/main"


def test_a_new_clone_of_the_empty_space_is_filled(source, tmp_path):
    models, cutoffs, _ = source
    out = tmp_path / "space"
    (out / ".git").mkdir(parents=True)
    (out / ".gitattributes").write_text("*.safetensors filter=lfs", encoding="utf-8")
    assert build_space(models, cutoffs, out)
    assert (out / ".git").is_dir() and (out / ".gitattributes").is_file()


def test_the_command_says_that_the_engine_has_to_be_accepted_first(source, tmp_path, capsys):
    models, cutoffs, _ = source
    assert command.main(["--models", str(models), "--cutoffs", str(cutoffs), "--out", str(tmp_path / "space")]) == 0
    assert "only once dir3-guard-compare has accepted" in capsys.readouterr().out


def test_a_folder_with_something_else_in_it_is_not_replaced(source, tmp_path):
    models, cutoffs, _ = source
    other = tmp_path / "home"
    other.mkdir()
    (other / "letter.txt").write_text("mine", encoding="utf-8")
    with pytest.raises(ValueError, match="holds something else"):
        build_space(models, cutoffs, other)
    assert (other / "letter.txt").read_text(encoding="utf-8") == "mine"


def test_the_docker_image_gets_the_same_guard():
    copied = re.findall(r"^COPY (bench/\S+) ", (bench_dir().parent / "services/guard/Dockerfile").read_text(), re.M)
    of_the_guard = {f"bench/models/{GUARD_RUN}.json", f"bench/models/{GUARD_RUN}/adapter", f"bench/{GUARD_CUTOFFS}"}
    assert {path for path in copied if "guard" in path} == of_the_guard


def test_files_that_do_not_belong_together_are_refused(source, tmp_path, monkeypatch, capsys):
    models, cutoffs, _ = source
    out = tmp_path / "space"
    weights = models / GUARD_RUN / "adapter" / "adapter_model.safetensors"
    weights.write_bytes(weights.read_bytes() + b"x")
    with pytest.raises(GuardUnavailable, match="small_guard: .*not the recorded adapter"):
        build_space(models, cutoffs, out)
    foreign = GateFiles(tmp_path / "other").write_cutoffs(0.0, 0.8, adapter="0" * 64)
    with pytest.raises(GuardUnavailable, match="small_guard: the cut-offs belong to another adapter"):
        build_space(models, foreign, out)
    assert not out.exists()
    arguments = ["--models", str(models), "--cutoffs", str(cutoffs), "--out", str(out)]
    assert command.main(arguments) == 1
    assert capsys.readouterr().out.count("\n") == 1
