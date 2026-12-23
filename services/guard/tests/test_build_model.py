"""The folder that goes to Hugging Face as a model: peft loads it as it is, and it holds no email."""

import json

import pytest
from dir3_bench.adaption_run import load_record, save_record
from dir3_bench.cli import main as bench
from dir3_bench.guard_prompt import BASE_MODEL
from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.paths import GUARD_RUN, bench_dir
from gate_files import GateFiles
from tiny_lm import tiny_qwen2

from dir3_guard import build_model as command
from dir3_guard.build_model import CARD, TOKENIZER, build_model


@pytest.fixture
def source(tmp_path):
    """(models folder, cut-offs file, card): the tiny adapter in the bench folder's layout, and a card that names it."""
    tiny = tiny_qwen2(tmp_path / "models")
    for name in TOKENIZER:
        (tiny.adapter_dir / name).write_text(name, encoding="utf-8")
    save_record(tiny.record, tmp_path / "models" / f"{GUARD_RUN}.json")
    adapter = tiny.record.adapter.adapter_sha256
    card = tmp_path / "card.md"
    card.write_text(f"The guard {adapter}", encoding="utf-8")
    return tmp_path / "models", GateFiles(tmp_path).write_cutoffs(0.0, 0.8, adapter=adapter), card


def test_the_folder_loads_as_it_is(source, tmp_path):
    from peft import PeftConfig
    from safetensors import safe_open

    models, cutoffs, card = source
    out = tmp_path / "model"
    files = build_model(models, cutoffs, out, card)
    assert {path.name for path in files} == {
        "README.md", "adapter_config.json", "adapter_model.safetensors", "cutoffs.json", "training-run.json", *TOKENIZER,
    }  # fmt: skip
    assert PeftConfig.from_pretrained(str(out)).base_model_name_or_path == BASE_MODEL
    with safe_open(out / "adapter_model.safetensors", framework="pt") as weights:
        assert not [name for name in weights.keys() if "language_model" in name]  # noqa: SIM118
    assert json.loads((out / "cutoffs.json").read_bytes())["high"] == 0.8
    assert build_model(models, cutoffs, out, card) == files  # once more, in place of the earlier one


def test_nothing_else_is_overwritten(source, tmp_path):
    models, cutoffs, card = source
    out = tmp_path / "notes"
    out.mkdir()
    (out / "mine.txt").write_text("keep", encoding="utf-8")
    with pytest.raises(ValueError, match="holds something else"):
        build_model(models, cutoffs, out, card)
    assert (out / "mine.txt").read_text(encoding="utf-8") == "keep"


def test_the_card_has_to_be_that_of_the_weights(source, tmp_path):
    models, cutoffs, card = source
    card.write_text("Another guard", encoding="utf-8")
    with pytest.raises(GuardUnavailable, match="the card of another guard"):
        build_model(models, cutoffs, tmp_path / "model", card)
    assert not (tmp_path / "model").exists()


def test_the_command_says_what_publishing_means(source, tmp_path, monkeypatch, capsys):
    models, cutoffs, card = source
    monkeypatch.setattr(command, "build_model", lambda *paths: build_model(*paths, card))
    assert command.main(["--models", str(models), "--cutoffs", str(cutoffs), "--out", str(tmp_path / "model")]) == 0
    assert "Nothing is uploaded." in capsys.readouterr().out


def test_the_committed_card_is_that_of_the_guard_in_use():
    if not CARD.exists():
        pytest.skip("the card is not written yet")
    assert bench(["model-card", "--out", str(CARD), "--check"]) == 0
    assert load_record(bench_dir() / "models" / f"{GUARD_RUN}.json").adapter.adapter_sha256 in CARD.read_text(
        encoding="utf-8"
    )
