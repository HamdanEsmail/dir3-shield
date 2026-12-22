"""The reference guard as the service loads it, from a tiny model with a real adapter. No download: see tiny_lm."""

import pytest
from dir3_bench.adaption_run import save_record
from dir3_bench.guards.base import GuardUnavailable
from gate_files import GateFiles
from tiny_lm import tiny_qwen2

from dir3_guard.engine import GuardInfo, answer, load_reference

EMAIL = "Invoice\n\nHello Mona, the invoice is attached."


@pytest.fixture
def tiny(tmp_path, monkeypatch):
    """The tiny model in the bench folder's layout: tmp_path/models and tmp_path/results/guard/cutoffs_v2.json."""
    tiny = tiny_qwen2(tmp_path / "models")
    tiny.install(monkeypatch)
    save_record(tiny.record, tmp_path / "models" / "guard_v2.json")
    return tiny


def test_the_reference_is_the_recorded_adapter_with_the_cut_offs_made_for_it(tiny, tmp_path):
    adapter = tiny.record.adapter.adapter_sha256
    cutoffs = GateFiles(tmp_path).write_cutoffs(0.1, 0.8, adapter=adapter)
    guard, info = load_reference(tmp_path / "models", cutoffs)
    assert info == GuardInfo(adapter, tiny.record.base_revision, quote_from=0.1, engine="reference")
    assert (guard.quote_from, guard.device) == (0.1, "cpu")
    got = answer(guard, info, EMAIL)
    assert 0 < got["score"] < 1 and (got["windows"], got["adapter_sha256"]) == (1, adapter)


def test_cut_offs_of_another_adapter_are_refused_before_the_model_is_loaded(tiny, tmp_path):
    cutoffs = GateFiles(tmp_path).write_cutoffs(0.1, 0.8, adapter="0" * 64)
    with pytest.raises(GuardUnavailable, match="small_guard: the cut-offs belong to another adapter"):
        load_reference(tmp_path / "models", cutoffs)
    assert tiny.loaded == []


def test_a_record_without_an_adapter_is_refused(tiny, tmp_path):
    cutoffs = GateFiles(tmp_path).write_cutoffs(0.1, 0.8)
    save_record(tiny.record.model_copy(update={"adapter": None}), tmp_path / "models" / "guard_v2.json")
    with pytest.raises(GuardUnavailable, match="small_guard: no adapter recorded"):
        load_reference(tmp_path / "models", cutoffs)
