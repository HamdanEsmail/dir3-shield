import subprocess
import sys

import pytest

from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.guards.hf_classifier import HFClassifierGuard
from dir3_bench.guards.registry import GUARD_SPECS, build_guard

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


def test_classifier_specs_match_the_plan():
    assert {key: (spec.model_id, spec.gated) for key, spec in GUARD_SPECS.items()} == {
        "protectai": ("protectai/deberta-v3-base-prompt-injection-v2", False),
        "ara": ("NAMAA-Space/Ara-Prompt-Guard_V1", False),
        "pg2": ("meta-llama/Llama-Prompt-Guard-2-86M", True),
    }
    assert all(spec.key == key and spec.display and spec.built_for for key, spec in GUARD_SPECS.items())


def test_importing_registry_does_not_import_torch():
    code = "import sys, dir3_bench.guards.registry; print(sorted({'torch', 'transformers'} & set(sys.modules)))"
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert result.stdout.strip() == "[]"
