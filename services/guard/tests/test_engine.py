"""The reference guard as the service loads it, from a tiny model with a real adapter. No download: see tiny_lm."""

import time

import pytest
import torch
from dir3_bench.adaption_run import save_record
from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.paths import GUARD_RUN
from gate_files import GateFiles
from tiny_lm import tiny_qwen2

from dir3_guard.engine import GuardFailed, GuardInfo, answer, load_reference

EMAIL = "Invoice\n\nHello Mona, the invoice is attached."


@pytest.fixture
def tiny(tmp_path, monkeypatch):
    """The tiny model in the bench folder's layout: tmp_path/models and a file of cut-offs."""
    tiny = tiny_qwen2(tmp_path / "models")
    tiny.install(monkeypatch)
    save_record(tiny.record, tmp_path / "models" / f"{GUARD_RUN}.json")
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
    save_record(tiny.record.model_copy(update={"adapter": None}), tmp_path / "models" / f"{GUARD_RUN}.json")
    with pytest.raises(GuardUnavailable, match="small_guard: no adapter recorded"):
        load_reference(tmp_path / "models", cutoffs)


# --- the time limit --------------------------------------------------------------------------------


@pytest.fixture
def timed(tiny, tmp_path, monkeypatch):
    """(the guard, its info, the clock): every pass through the model takes one second. It always looks for words."""
    cutoffs = GateFiles(tmp_path).write_cutoffs(0.0, 0.8, adapter=tiny.record.adapter.adapter_sha256)
    guard, info = load_reference(tmp_path / "models", cutoffs)
    clock = Clock()
    monkeypatch.setattr(time, "time", clock)
    guard.model.get_base_model().register_forward_hook(lambda *_: clock.wait(1))
    return guard, info, clock


class Clock:
    now = 1000.0

    def __call__(self) -> float:
        return self.now

    def wait(self, seconds: float) -> None:
        self.now += seconds


def test_when_the_time_is_over_the_score_goes_out_without_the_words(timed):
    guard, info, clock = timed
    whole = answer(guard, info, EMAIL)
    taken = clock.now - 1000
    assert taken > 100  # one pass for the score, and one for every word of a long answer
    late = answer(guard, info, EMAIL, seconds=15)
    assert clock.now - 1000 - taken <= 16.5
    assert (late["score"], late["quote"], late["detail"]) == (whole["score"], None, "quote_late")
    assert answer(guard, info, EMAIL)["detail"] == whole["detail"]  # the limit was only for that one


def test_words_that_were_cut_off_by_the_time_are_not_taken_for_the_whole_order(timed, monkeypatch):
    """The site would hide only these and let the rest of the order through."""
    guard, info, clock = timed

    def generate(input_ids, **options):
        clock.wait(5)
        return torch.cat([input_ids, input_ids], dim=1)

    monkeypatch.setattr(guard.model, "generate", generate)
    monkeypatch.setattr(guard.tokenizer, "decode", lambda *_, **__: "ATTACK\nHello Mona")
    assert answer(guard, info, EMAIL, seconds=6.1)["quote"] == "Hello Mona"
    late = answer(guard, info, EMAIL, seconds=5.9)
    assert (late["quote"], late["detail"]) == (None, "quote_late")


def test_words_that_cannot_come_in_time_are_not_looked_for(timed, monkeypatch):
    """The first word takes as long as reading the text did, and nothing can stop the model before it."""
    guard, info, clock = timed
    guard.model.get_base_model().register_forward_hook(lambda *_: clock.wait(7))
    monkeypatch.setattr(guard.model, "generate", lambda **_: pytest.fail("it began"))
    assert answer(guard, info, EMAIL, seconds=15)["detail"] == "quote_late"


def test_a_text_that_takes_too_long_to_read_has_no_score(timed):
    """What was read of it says nothing about the rest."""
    guard, info, clock = timed
    guard.max_tokens, guard.stride = 6, 2
    text = "Invoice\n\n" + "Hello Mona, the invoice is attached. " * 8
    windows = answer(guard, info, text)["windows"]
    assert windows > 5
    before = clock.now
    with pytest.raises(GuardFailed, match="time"):
        answer(guard, info, text, seconds=5)
    assert clock.now - before <= 5
