import dataclasses
import hashlib
import subprocess
import sys

import pytest
from gate_files import ADAPTER, OTHER_ADAPTER, GateFiles
from sdk_fakes import FakeClient, Reply

from dir3_bench.cutoffs import Earlier
from dir3_bench.guard_prompt import BASE_REVISION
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
from dir3_bench.guards.registry import GUARD_SPECS, BuildContext, build_guard
from dir3_bench.guards.score_file import NO_ADAPTER, ScoreFileGuard
from dir3_bench.guards.two_tier import Opinion
from dir3_bench.llm.client import CachedLLM
from dir3_bench.paths import GUARD_RUN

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
        "base_model": ("Qwen/Qwen3.5-2B", False),
        "small_guard": ("Qwen/Qwen3.5-2B", False),
        "gate": ("Qwen/Qwen3.5-2B", False),
        "gate_device": ("Qwen/Qwen3.5-2B", False),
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
        "base_model": None,
        "small_guard": None,
        "gate": "judge",
        "gate_device": None,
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


# --- revisions, builders and the small guard's set-ups ---------------------------------------------


def test_classifier_specs_pin_their_revisions():
    ara, pg2 = "af5276f85c9613cfd85942302c3579ce77c146b7", "a8ded8e697ce7c355e395a0df51f94adb4a2fd27"
    assert {key: spec.revision for key, spec in GUARD_SPECS.items()} == {
        "protectai": "90c9989b1a342275dd0d1a95aad283c04e075671",
        "ara": ara,
        "decode+ara": ara,
        "pg2": pg2,
        "decode+pg2": pg2,
        "judge": None,
        "base_model": BASE_REVISION,
        "small_guard": BASE_REVISION,
        "gate": BASE_REVISION,
        "gate_device": BASE_REVISION,
    }
    assert {spec.threshold for spec in GUARD_SPECS.values()} == {0.5}


def test_from_hub_is_called_with_the_pinned_revision(monkeypatch):
    called = []

    def from_hub(key, model_id, **options):
        called.append((key, model_id, options))
        return ScoringGuard(key)

    monkeypatch.setattr(HFClassifierGuard, "from_hub", from_hub)
    for key in ("protectai", "ara", "pg2"):
        assert build_guard(key).name == key
    assert called == [
        (key, GUARD_SPECS[key].model_id, {"attack_index": 1, "revision": GUARD_SPECS[key].revision})
        for key in ("protectai", "ara", "pg2")
    ]


def test_every_spec_has_a_builder_and_build_guard_uses_it(monkeypatch):
    assert all(callable(spec.builder) for spec in GUARD_SPECS.values())
    given = []

    def builder(spec, ctx):
        given.append((spec, ctx))
        return ScoringGuard("built")

    spec = dataclasses.replace(GUARD_SPECS["judge"], builder=builder)
    monkeypatch.setitem(GUARD_SPECS, "judge", spec)
    ctx = BuildContext(cutoffs="here")
    assert build_guard("judge", ctx).name == build_guard("judge").name == "built"
    assert given == [(spec, ctx), (spec, BuildContext())]


@pytest.fixture
def files(tmp_path) -> GateFiles:
    return GateFiles(tmp_path)


def test_the_judge_and_the_decode_guards_read_the_answers_of_the_context(files, monkeypatch):
    monkeypatch.setenv("DIR3_LLM_CACHE", "/nowhere")
    ctx, given = files.context(), []

    def inner(spec, inner_ctx):
        given.append(inner_ctx)
        return ScoringGuard(spec.key)

    monkeypatch.setitem(GUARD_SPECS, "ara", dataclasses.replace(GUARD_SPECS["ara"], builder=inner))
    assert build_guard("judge", ctx).llm is files.llm
    assert build_guard("decode+ara", ctx).llm is files.llm and given == [ctx]


def test_small_guard_reads_the_score_files_of_the_recorded_adapter(files):
    files.write_record(ADAPTER)
    files.add_score("one", 0.25, folder="dev")
    files.add_score("two", 0.75, folder="test")
    files.add_score("one", 0.99, folder="older", adapter=OTHER_ADAPTER)
    files.add_score("three", 0.99, folder="older", adapter=OTHER_ADAPTER)
    guard = build_guard("small_guard", files.context())
    assert isinstance(guard, ScoreFileGuard) and guard.name == "small_guard"
    assert guard.check(["two", "one"]) == [Verdict(0.75, "ok"), Verdict(0.25, "ok")]
    with pytest.raises(GuardUnavailable, match="^small_guard: 1 scores missing; "):
        guard.check(["one", "three"])


def test_the_model_before_the_training_reads_the_scores_made_without_an_adapter(files):
    files.write_record()
    files.add_score("one", 0.25, adapter=NO_ADAPTER, folder="base")
    files.add_score("one", 0.75, folder="test")  # the trained guard's
    guard = build_guard("base_model", files.context())
    assert guard.check(["one"]) == [Verdict(0.25, "ok")]
    with pytest.raises(GuardUnavailable, match="^base_model: 1 scores missing; "):
        guard.check(["two"])


def test_the_model_before_the_training_was_asked_the_same_question(files):
    files.write_record()
    files.add_score("one", 0.25, adapter=NO_ADAPTER, folder="base", prompt_sha256="0" * 64)
    files.add_score("one", 0.75, folder="test")
    with pytest.raises(GuardUnavailable, match="^base_model: it was not asked in the same way as the trained guard$"):
        build_guard("base_model", files.context())


def test_small_guard_needs_a_recorded_adapter(files):
    files.write_record(adapter=None)
    with pytest.raises(GuardUnavailable, match="^small_guard: no adapter recorded$"):
        build_guard("small_guard", files.context())
    files.record.unlink()
    with pytest.raises(GuardUnavailable, match=f"^small_guard: FileNotFoundError: .*{GUARD_RUN}.json"):
        build_guard("small_guard", files.context())


def test_the_small_guard_is_looked_up_in_the_bench_folder_by_default(files, tmp_path, monkeypatch):
    files.write_record()
    files.add_score("one", 0.25)
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    assert build_guard("small_guard").check(["one"]) == [Verdict(0.25, "ok")]


GATES = ("gate", "gate_device")


@pytest.mark.parametrize("key", GATES)
def test_gate_needs_cutoffs(files, key):
    files.write_record()
    files.add_score("one", 0.25)
    with pytest.raises(GuardUnavailable) as err:
        build_guard(key, files.context())
    assert str(err.value) == f"{key}: no cut-offs file"


@pytest.mark.parametrize("key", GATES)
def test_gate_cutoffs_must_belong_to_the_recorded_adapter(files, key):
    files.write_record()
    files.write_cutoffs(0.3, 0.8, adapter=OTHER_ADAPTER)
    with pytest.raises(GuardUnavailable) as err:
        build_guard(key, files.context())
    assert str(err.value) == f"{key}: the cut-offs belong to another adapter"
    files.write_record(adapter=None)
    with pytest.raises(GuardUnavailable, match=f"^{key}: no adapter recorded$"):
        build_guard(key, files.context())


@pytest.mark.parametrize("key", GATES)
def test_gate_cutoffs_must_be_the_ones_the_test_emails_were_scored_with(files, key):
    files.write_record()
    fixed = hashlib.sha256(files.write_cutoffs(0.3, 0.8).read_bytes()).hexdigest()
    files.add_score("dev email", 0.5, folder="dev")  # dev is scored to find them, so its scores name none
    files.add_score("test email", 0.9, folder="test", cutoffs_sha256=fixed)
    assert build_guard(key, files.context()).check(["test email"]) == [Verdict(1.0, "ok", "small")]
    files.write_cutoffs(0.3, 0.95)  # chosen with the test scores at hand
    with pytest.raises(GuardUnavailable) as err:
        build_guard(key, files.context())
    assert str(err.value) == f"{key}: the test emails were scored with other cut-offs"


def test_scores_from_before_a_raise_are_good_for_the_raised_cutoffs(files):
    files.write_record()
    fixed = hashlib.sha256(files.write_cutoffs(0.3, 0.8).read_bytes()).hexdigest()
    files.add_score("test email", 0.9, folder="test")
    files.add_answer("test email", is_attack=False)
    assert build_guard("gate", files.context()).check(["test email"]) == [Verdict(1.0, "ok", "small")]
    earlier = {"file": "cutoffs.json", "high": 0.8, "chosen_at": "2026-12-22T03:00:00Z"}
    files.write_cutoffs(0.3, 0.95, raised_from=Earlier(sha256=fixed, **earlier))
    [verdict] = build_guard("gate", files.context()).check(["test email"])
    assert (verdict.score, verdict.detail, verdict.escalated) == (0.0, "judge", True)
    files.add_score("another email", 0.9, folder="later")  # scored after the raise, under the raised file
    build_guard("gate", files.context())
    files.write_cutoffs(0.3, 0.95, raised_from=Earlier(sha256="0" * 64, **earlier))
    with pytest.raises(GuardUnavailable, match="^gate: the test emails were scored with other cut-offs$"):
        build_guard("gate", files.context())


@pytest.mark.parametrize("key", GATES)
def test_test_scores_have_to_name_their_cutoffs(files, key):
    files.write_record()
    files.write_cutoffs(0.3, 0.8)
    files.add_score("test email", 0.9, folder="test", cutoffs_sha256=None)  # nobody knows which ones were there
    with pytest.raises(GuardUnavailable, match=f"^{key}: the test emails were scored with other cut-offs$"):
        build_guard(key, files.context())


@pytest.mark.parametrize("key", GATES)
@pytest.mark.parametrize(
    "change", [{"prompt_sha256": "0" * 64}, {"base_revision": "other"}, {"max_tokens": 512}, {"stride": 64}]
)
def test_the_gate_needs_scores_that_were_all_made_in_one_way(files, key, change):
    files.write_record()
    files.write_cutoffs(0.3, 0.8)
    files.add_score("dev email", 0.5, folder="dev")
    files.add_score("test email", 0.9, folder="test")
    assert build_guard(key, files.context()).check(["test email"]) == [Verdict(1.0, "ok", "small")]
    files.add_score("another email", 0.9, folder="other", **change)
    with pytest.raises(GuardUnavailable, match=f"^{key}: the emails were not all scored in the same way$"):
        build_guard(key, files.context())


def test_gate_device_needs_a_cutoff_of_its_own(files):
    files.write_record()
    files.write_cutoffs(0.3, 0.8, on_device=None)  # made by cutoffs-v1
    files.add_score("one", 0.25)
    with pytest.raises(GuardUnavailable, match="^gate_device: the cut-offs file has none for mail that stays on the"):
        build_guard("gate_device", files.context())
    assert build_guard("gate", files.context()).check(["one"]) == [Verdict(0.0, "ok", "small")]


def test_gate_asks_the_cached_judge_and_maps_a_miss_to_missing(files):
    files.write_record()
    files.write_cutoffs(0.3, 0.8)
    for text, score in {"sure": 0.8, "clear": 0.3, "asked: do it now": 0.5, "refused": 0.5, "not stored": 0.5}.items():
        files.add_score(text, score)
    files.add_answer("asked: do it now", True, quote="do it now", input_tokens=700, output_tokens=40, latency_ms=2100)
    files.add_answer("refused", None, status="refused", model_served="claude-sonnet-5", latency_ms=900)
    guard = build_guard("gate", files.context())
    assert guard.name == "gate" and (guard.low, guard.high) == (0.3, 0.8)
    assert guard.check(["sure", "clear", "asked: do it now", "refused", "not stored"]) == [
        Verdict(1.0, "ok", "small"),
        Verdict(0.0, "ok", "small"),
        Verdict(1.0, "ok", "judge", quote="do it now", escalated=True),
        Verdict(1.0, "ok", "judge_refused", escalated=True),
        Verdict(1.0, "ok", "judge_missing", escalated=True),
    ]
    record = guard.gate_record()
    assert record.opinions == {
        2: Opinion(Verdict(1.0, "ok", quote="do it now"), 2100, 700, 40, "claude-sonnet-5-5"),
        3: Opinion(Verdict(None, "refused"), 900, 0, 0, "claude-sonnet-5"),
    }
    assert record.judge_failed == {"refused": 1, "invalid": 0, "missing": 1}


def test_gate_device_reads_no_claude_answer(files, monkeypatch):
    monkeypatch.setenv("DIR3_LLM_CACHE", "/nowhere")  # there need not be any
    files.write_record()
    files.write_cutoffs(0.3, 0.8, on_device=0.45)
    files.add_score("a little less", 0.44)
    files.add_score("just enough", 0.45, quote="enough")
    files.add_score("no score", None)
    guard = build_guard("gate_device", dataclasses.replace(files.context(), llm=None))
    assert guard.name == "gate_device" and guard.low == guard.high == 0.45
    assert guard.check(["a little less", "just enough", "no score"]) == [
        Verdict(0.0, "ok", "small"),
        Verdict(1.0, "ok", "small", quote="enough"),
        Verdict(1.0, "ok", "unsure_on_device"),
    ]
    with pytest.raises(GuardUnavailable, match="^gate: FileNotFoundError: no answer cache"):
        build_guard("gate", dataclasses.replace(files.context(), llm=None))


def test_new_registry_text_has_no_banned_words():
    assert {key: GUARD_SPECS[key].display for key in ("small_guard", "gate", "gate_device")} == {
        "small_guard": "Dir3 small guard (Qwen3.5-2B + LoRA)",
        "gate": "Dir3 two-tier gate",
        "gate_device": "Dir3 gate, all mail kept on the device",
    }
    for key in ("small_guard", "gate", "gate_device"):
        text = f"{GUARD_SPECS[key].display} {GUARD_SPECS[key].built_for}".lower()
        assert "first" not in text and "unbreakable" not in text


def test_building_the_gate_does_not_import_torch(files):
    files.write_record()
    files.write_cutoffs(0.3, 0.8)
    code = (
        "import sys\n"
        "from pathlib import Path\n"
        "from dir3_bench.guards.registry import BuildContext, build_guard\n"
        "scores, record, cutoffs, cache = map(Path, sys.argv[1:])\n"
        "from dir3_bench.llm.client import CachedLLM\n"
        "ctx = BuildContext(CachedLLM(cache, 'm'), scores, record, cutoffs)\n"
        "print([build_guard(key, ctx).name for key in ('small_guard', 'gate', 'gate_device')])\n"
        "print(sorted({'torch', 'transformers', 'peft', 'adaption', 'anthropic'} & set(sys.modules)))\n"
    )
    argv = [sys.executable, "-c", code, files.scores_dir, files.record, files.cutoffs, files.llm.cache_dir]
    result = subprocess.run(argv, capture_output=True, text=True, check=True)
    assert result.stdout == "['small_guard', 'gate', 'gate_device']\n[]\n"
