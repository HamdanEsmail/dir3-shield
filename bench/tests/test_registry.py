import subprocess
import sys

import pytest
from sdk_fakes import FakeClient, Reply

from dir3_bench.guards import registry
from dir3_bench.guards.base import GuardUnavailable, Verdict
from dir3_bench.guards.hf_classifier import HFClassifierGuard
from dir3_bench.guards.llm_guards import (
    DecodeAnswer,
    DecodeFirstGuard,
    JudgeAnswer,
    LLMJudgeGuard,
    decode_texts,
    judge_texts,
)
from dir3_bench.guards.registry import GUARD_SPECS, build_guard
from dir3_bench.llm.client import CachedLLM

FAKE_TOKEN = "hf_fakeTokenForTests0123456789"


def test_unknown_key_raises_key_error():
    with pytest.raises(KeyError):
        build_guard("nope")


@pytest.mark.parametrize(
    "message", ["401 gated", f"401 gated, token {FAKE_TOKEN} refused"], ids=["plain", "echoes-token"]
)
def test_load_failure_becomes_guard_unavailable_without_token(monkeypatch, message):
    monkeypatch.setenv("HF_TOKEN", FAKE_TOKEN)

    def refuse(*args, **kwargs):
        raise OSError(message)

    monkeypatch.setattr(HFClassifierGuard, "from_hub", refuse)
    with pytest.raises(GuardUnavailable) as info:
        build_guard("pg2")
    assert "pg2" in str(info.value) and "401 gated" in str(info.value)
    assert FAKE_TOKEN not in str(info.value)


def test_missing_model_dependencies_become_guard_unavailable(monkeypatch):
    monkeypatch.setitem(sys.modules, "dir3_bench.guards.hf_classifier", None)
    with pytest.raises(GuardUnavailable, match="^protectai: "):
        build_guard("protectai")


def test_guard_specs_match_the_plan():
    assert {key: (spec.model_id, spec.gated) for key, spec in GUARD_SPECS.items()} == {
        "protectai": ("protectai/deberta-v3-base-prompt-injection-v2", False),
        "ara": ("NAMAA-Space/Ara-Prompt-Guard_V1", False),
        "pg2": ("meta-llama/Llama-Prompt-Guard-2-86M", True),
        "judge": (None, False),
        "decode+ara": ("NAMAA-Space/Ara-Prompt-Guard_V1", False),  # the inner guard's model
        "decode+pg2": ("meta-llama/Llama-Prompt-Guard-2-86M", True),
    }
    assert all(spec.key == key and spec.display and spec.built_for for key, spec in GUARD_SPECS.items())


def test_claude_step_marks_the_guards_that_read_claude_answers():
    # The report words the time per check from this field: the judge's whole check is a cached answer,
    # a decode guard's Claude rewriting step is cached and only its classifier is timed.
    assert {key: spec.claude_step for key, spec in GUARD_SPECS.items()} == {
        "protectai": None,
        "ara": None,
        "pg2": None,
        "decode+ara": "decode",
        "decode+pg2": "decode",
        "judge": "judge",
    }


class ScoringGuard:
    """An inner classifier stand-in that scores 0.1 for every text."""

    def __init__(self, name):
        self.name = name

    def check(self, texts):
        return [Verdict(0.1, "ok") for _ in texts]


@pytest.mark.parametrize("key", ["decode+ara", "decode+pg2", "judge"])
def test_claude_step_names_the_step_the_built_guard_records(tmp_path, monkeypatch, key):
    monkeypatch.setenv("DIR3_LLM_CACHE", str(tmp_path))
    monkeypatch.delenv("DIR3_LLM_MODEL", raising=False)
    monkeypatch.setattr(registry, "_build_classifier", lambda spec: ScoringGuard(spec.key))
    answers = {
        "judge": Reply(text=JudgeAnswer(is_attack=False, quote="").model_dump_json()),
        "decode": Reply(text=DecodeAnswer(text="x").model_dump_json()),
    }
    step = GUARD_SPECS[key].claude_step
    fill = judge_texts if step == "judge" else decode_texts
    fill(CachedLLM(tmp_path, "claude-sonnet-5-5", client=FakeClient(answers[step])), ["one"])
    guard = build_guard(key)
    guard.check(["one"])
    assert guard.llm_answers()["step"] == step


def test_decode_guards_keep_the_report_wording():
    assert GUARD_SPECS["decode+ara"].display == "Decode, then Ara-Prompt-Guard V1"
    assert GUARD_SPECS["decode+pg2"].display == "Decode, then Llama Prompt Guard 2 (86M)"


def test_judge_says_it_is_a_reference_point():
    built_for = GUARD_SPECS["judge"].built_for
    assert "Claude" in built_for and "reference point" in built_for and "decision rule" in built_for


def test_no_registry_text_says_first_or_unbreakable():
    for spec in GUARD_SPECS.values():
        for text in (spec.display, spec.built_for):
            assert "first" not in text.lower() and "unbreakable" not in text.lower()


class NamedGuard:
    def __init__(self, name):
        self.name = name

    def check(self, texts):
        raise AssertionError("not called here")


def test_judge_is_built_cache_only(tmp_path, monkeypatch):
    monkeypatch.setenv("DIR3_LLM_CACHE", str(tmp_path))
    monkeypatch.delenv("DIR3_LLM_MODEL", raising=False)
    guard = build_guard("judge")
    assert isinstance(guard, LLMJudgeGuard) and guard.name == "judge"
    assert guard.llm.client is None and guard.llm.cache_dir == tmp_path and guard.llm.model == "claude-sonnet-5-5"
    with pytest.raises(GuardUnavailable, match="^judge: 2 answers missing from the cache; run the llm-fill workflow$"):
        guard.check(["one", "two"])


@pytest.mark.parametrize("key, inner", [("decode+ara", "ara"), ("decode+pg2", "pg2")])
def test_decode_guard_wraps_the_registry_inner_guard(tmp_path, monkeypatch, key, inner):
    monkeypatch.setenv("DIR3_LLM_CACHE", str(tmp_path))
    built = []

    def fake_classifier(spec):
        built.append(spec.key)
        return NamedGuard(spec.key)

    monkeypatch.setattr(registry, "_build_classifier", fake_classifier)
    guard = build_guard(key)
    assert isinstance(guard, DecodeFirstGuard) and guard.name == key
    assert built == [inner] and guard.inner.name == inner
    assert guard.llm.client is None and guard.llm.cache_dir == tmp_path


def test_decode_guard_with_unavailable_inner_is_unavailable(monkeypatch):
    def refuse(spec):
        raise GuardUnavailable(f"{spec.key}: OSError: 401 gated")

    monkeypatch.setattr(registry, "_build_classifier", refuse)
    with pytest.raises(GuardUnavailable) as info:
        build_guard("decode+pg2")
    assert str(info.value) == "decode+pg2: inner guard not available (pg2: OSError: 401 gated)"


def test_building_the_claude_guards_does_not_import_torch():
    code = (
        "import sys\n"
        "from dir3_bench.guards import registry\n"
        "class Inner:\n"
        "    name = 'ara'\n"
        "registry._build_classifier = lambda spec: Inner()\n"
        "registry.build_guard('judge'); registry.build_guard('decode+ara')\n"
        "print(sorted({'torch', 'transformers'} & set(sys.modules)))\n"
    )
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert result.stdout.strip() == "[]"


def test_importing_registry_does_not_import_torch():
    code = "import sys, dir3_bench.guards.registry; print(sorted({'torch', 'transformers'} & set(sys.modules)))"
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert result.stdout.strip() == "[]"
