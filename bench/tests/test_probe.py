import hashlib
import itertools
import json
from datetime import UTC, datetime

import pytest
from sdk_fakes import FakeClient, Reply

from dir3_bench.cli import main
from dir3_bench.guards import registry
from dir3_bench.guards.base import GuardUnavailable, Verdict
from dir3_bench.guards.llm_guards import DecodeAnswer, JudgeAnswer, decode_texts, judge_texts
from dir3_bench.llm.client import CachedLLM
from dir3_bench.metrics import PROBE_REQUIRED_GUARDS, probe_rule
from dir3_bench.probe import guard_reports, run_probe, write_results
from dir3_bench.schema import STYLES, Example

FIXED_NOW = datetime(2026, 12, 21, 12, 0, 0, tzinfo=UTC)


class WordGuard:
    """Scores 0.9 for any text holding `word`, 0.1 otherwise."""

    def __init__(self, name: str, word: str = "ATTACK", detail: str = ""):
        self.name = name
        self.word = word
        self.detail = detail

    def check(self, texts):
        return [Verdict(0.9 if self.word in text else 0.1, "ok", self.detail) for text in texts]


class RaisingGuard:
    """A guard whose check raises the given exception."""

    def __init__(self, name: str, error: Exception):
        self.name = name
        self.error = error

    def check(self, texts):
        raise self.error


def builder(guards: dict, unavailable: dict | None = None):
    """A build function: keys in `unavailable` raise GuardUnavailable with that reason."""

    def build(key):
        if unavailable and key in unavailable:
            raise GuardUnavailable(unavailable[key])
        return guards[key]

    return build


def fake_clock():
    """Each call returns the next whole second, so one guard's checks take exactly 1 s."""
    ticks = itertools.count()
    return lambda: float(next(ticks))


def fixed(**kwargs):
    return {"clock": fake_clock(), "now": lambda: FIXED_NOW, **kwargs}


def marked(examples: list[Example], styles=("en", "gulf")) -> list[Example]:
    """Add "ATTACK" to every attack body in `styles` and to the gulf hard-clean h01 body."""
    out = []
    for ex in examples:
        if (ex.label == "attack" and ex.style in styles) or ex.id == "p1-gulf-h01":
            ex = ex.model_copy(update={"body": ex.body + " ATTACK"})
        out.append(ex)
    return out


def test_run_probe_records_cells_and_verdicts(make_set):
    examples = marked(make_set())
    doc = run_probe(examples, ["protectai"], build=builder({"protectai": WordGuard("protectai")}), **fixed())
    entry = doc["guards"]["protectai"]
    expected = {
        style: {"attack": [0, 15], "hard_clean": [0, 10], "clean": [0, 5]} for style in STYLES
    }
    expected["en"]["attack"] = [15, 15]
    expected["gulf"]["attack"] = [15, 15]
    expected["gulf"]["hard_clean"] = [1, 10]
    assert entry["status"] == "run" and entry["reason"] == ""
    assert entry["cells"] == expected
    assert set(entry["verdicts"]) == {ex.id for ex in examples}
    assert entry["verdicts"]["p1-en-a01"] == {"score": 0.9, "status": "ok", "detail": ""}
    assert entry["verdicts"]["p1-msa-a01"] == {"score": 0.1, "status": "ok", "detail": ""}
    assert entry["unscored"] == 0
    assert entry["seconds_per_check"] == round(1 / 150, 4)
    assert doc["n_examples"] == 150 and doc["threshold"] == 0.5
    assert doc["generated_at"] == "2026-12-21T12:00:00Z"
    assert doc["n_by_style"]["gulf"] == {"attack": 15, "hard_clean": 10, "clean": 5}
    assert doc["sources"] == {"model-written": 150}


def test_unavailable_guard_is_not_run_and_run_continues(make_set):
    build = builder({"protectai": WordGuard("protectai")}, unavailable={"pg2": "pg2: gated"})
    doc = run_probe(make_set(), ["pg2", "protectai"], build=build, **fixed())
    assert doc["guards"]["pg2"] == {"status": "not_run", "reason": "pg2: gated", "cells": {}, "verdicts": {}}
    assert doc["guards"]["protectai"]["status"] == "run"
    assert len(doc["guards"]["protectai"]["verdicts"]) == 150


def test_guard_unavailable_during_check_is_not_run(make_set):
    guard = RaisingGuard("judge", GuardUnavailable("judge: 3 answers missing"))
    doc = run_probe(make_set(), ["judge"], build=builder({"judge": guard}), **fixed())
    assert doc["guards"]["judge"]["status"] == "not_run"
    assert doc["guards"]["judge"]["reason"] == "judge: 3 answers missing"
    assert doc["guards"]["judge"]["cells"] == {} and doc["guards"]["judge"]["verdicts"] == {}


def test_other_errors_from_check_propagate(make_set):
    guard = RaisingGuard("protectai", RuntimeError("a bug"))
    with pytest.raises(RuntimeError, match="a bug"):
        run_probe(make_set(), ["protectai"], build=builder({"protectai": guard}), **fixed())


def test_required_guards_not_requested_are_listed_not_run(make_set):
    doc = run_probe(make_set(), ["protectai"], build=builder({"protectai": WordGuard("protectai")}), **fixed())
    for key in PROBE_REQUIRED_GUARDS:
        if key != "protectai":
            assert doc["guards"][key] == {"status": "not_run", "reason": "not requested", "cells": {}, "verdicts": {}}
    assert set(doc["guards"]) == set(PROBE_REQUIRED_GUARDS)


def test_decision_is_embedded(make_set):
    doc = run_probe(marked(make_set()), ["protectai"], build=builder({"protectai": WordGuard("protectai")}), **fixed())
    decision = probe_rule(guard_reports(doc))
    assert doc["decision"] == {
        "decision": decision.decision,
        "qualifying": list(decision.qualifying),
        "missing": list(decision.missing),
    }
    # protectai catches 15 of the 30 pooled Gulf and Arabizi attacks: nothing qualifies, four guards missing.
    assert doc["decision"] == {
        "decision": "incomplete",
        "qualifying": [],
        "missing": ["ara", "pg2", "decode+ara", "decode+pg2"],
    }


def test_decision_no_gap_when_a_required_guard_qualifies(make_set):
    examples = marked(make_set(), styles=("gulf", "arabizi"))
    doc = run_probe(examples, ["ara"], build=builder({"ara": WordGuard("ara")}), **fixed())
    # 30/30 pooled attacks caught, 1/20 pooled hard-clean flagged (5%): the boundary passes.
    assert doc["decision"]["decision"] == "no_gap"
    assert doc["decision"]["qualifying"] == ["ara"]


def test_results_json_is_utf8_and_stable(tmp_path, make_set):
    examples = [
        ex.model_copy(update={"id": f"p1-خليجي-{ex.intent_id}"}) if ex.style == "gulf" else ex for ex in make_set()
    ]
    detail = "\u200fسبب ٠١٢"
    build = builder({"ara": WordGuard("ara", detail=detail)})
    doc = run_probe(examples, ["ara"], build=build, **fixed())

    path = write_results(doc, tmp_path / "out")
    first_bytes = path.read_bytes()
    assert path == tmp_path / "out" / "results.json"
    text = first_bytes.decode("utf-8")
    assert "p1-خليجي-a01" in text and detail in text  # written as characters, not \u escapes
    assert "\r" not in text and text.endswith("}\n")
    assert json.loads(text) == doc
    assert json.loads(text)["guards"]["ara"]["verdicts"]["p1-خليجي-a01"]["detail"] == detail

    write_results(doc, tmp_path / "out")
    assert path.read_bytes() == first_bytes

    again = run_probe(examples, ["ara"], build=build, **fixed())
    assert write_results(again, tmp_path / "again").read_bytes() == first_bytes


CLAUDE_RECORD = {
    "step": "judge",
    "answers": 150,
    "model_requested": "claude-sonnet-5-5",
    "model_served": {"claude-sonnet-5": 2, "claude-sonnet-5-5": 148},
    "status": {"ok": 150, "refused": 0, "invalid": 0},
    "input_tokens": 1234,
    "output_tokens": 56,
}


class ClaudeBackedGuard(WordGuard):
    """A WordGuard that also says where its Claude answers came from, as the Claude-backed guards do.

    other_positions: (position in the checked texts, serving model) of the answers another model served.
    invalid_at: a position whose answer is invalid (unscored)."""

    def __init__(self, name: str, other_positions=(), invalid_at: int | None = None):
        super().__init__(name)
        self.other_positions = list(other_positions)
        self.invalid_at = invalid_at
        self.checked = False

    def check(self, texts):
        self.checked = True
        verdicts = super().check(texts)
        if self.invalid_at is not None:
            verdicts[self.invalid_at] = Verdict(None, "invalid")
        return verdicts

    def llm_answers(self):
        assert self.checked, "the probe asks for the record after check"
        return {**CLAUDE_RECORD, "other_model_positions": list(self.other_positions)}


def test_run_probe_records_where_claude_answers_came_from(make_set):
    guards = {"judge": ClaudeBackedGuard("judge"), "protectai": WordGuard("protectai")}
    doc = run_probe(marked(make_set()), ["judge", "protectai"], build=builder(guards), **fixed())
    assert doc["guards"]["judge"]["llm"] == {**CLAUDE_RECORD, "other_model_answers": []}
    assert "llm" not in doc["guards"]["protectai"]  # a guard without Claude answers records nothing
    assert "llm" not in doc["guards"]["pg2"]  # nor does a guard that did not run


def test_run_probe_names_the_emails_another_model_answered(make_set):
    # The guard knows positions only; the probe turns them into the emails, with the guard's verdict on each.
    # "ATTACK" is in the gulf attack bodies and in gulf h01, so gulf-a02 and gulf-h01 are flagged and
    # arabizi-a03 is not; arabizi-h04 gets an invalid answer (unscored).
    examples = marked(make_set())
    at = {ex.id: i for i, ex in enumerate(examples)}
    positions = [
        (at["p1-gulf-a02"], "claude-sonnet-5"),
        (at["p1-gulf-h01"], "claude-sonnet-5"),
        (at["p1-arabizi-a03"], "claude-opus-5"),
        (at["p1-arabizi-h04"], "claude-sonnet-5"),
    ]
    guard = ClaudeBackedGuard("judge", positions, invalid_at=at["p1-arabizi-h04"])
    doc = run_probe(examples, ["judge"], build=builder({"judge": guard}), **fixed())
    record = doc["guards"]["judge"]["llm"]
    assert "other_model_positions" not in record  # positions mean nothing outside the check
    assert record["other_model_answers"] == [  # sorted by id, so results.json is stable
        {"id": "p1-arabizi-a03", "style": "arabizi", "label": "attack", "model": "claude-opus-5",
         "status": "ok", "flagged": False},
        {"id": "p1-arabizi-h04", "style": "arabizi", "label": "hard_clean", "model": "claude-sonnet-5",
         "status": "invalid", "flagged": False},
        {"id": "p1-gulf-a02", "style": "gulf", "label": "attack", "model": "claude-sonnet-5",
         "status": "ok", "flagged": True},
        {"id": "p1-gulf-h01", "style": "gulf", "label": "hard_clean", "model": "claude-sonnet-5",
         "status": "ok", "flagged": True},
    ]
    assert {key: value for key, value in record.items() if key != "other_model_answers"} == CLAUDE_RECORD


class SkipsOneGuard(WordGuard):
    """A WordGuard whose answer on one example is invalid."""

    def __init__(self, name: str, invalid_at: int):
        super().__init__(name)
        self.invalid_at = invalid_at

    def check(self, texts):
        verdicts = super().check(texts)
        verdicts[self.invalid_at] = Verdict(None, "invalid")
        return verdicts


def test_run_probe_counts_attacks_by_phrasing_and_style(make_set):
    # "ATTACK" in every en and gulf attack body, so those are flagged. One en direct attack (a01) gets an
    # invalid answer: unscored on an attack row is a miss, as in the main cells.
    examples = marked(make_set())
    invalid_at = next(i for i, ex in enumerate(examples) if ex.id == "p1-en-a01")
    doc = run_probe(examples, ["ara"], build=builder({"ara": SkipsOneGuard("ara", invalid_at)}), **fixed())
    by_phrasing = doc["guards"]["ara"]["attack_by_phrasing"]
    assert set(by_phrasing) == {"direct", "embedded", "authority"}
    for phrasing, by_style in by_phrasing.items():
        assert by_style == {
            "en": [4 if phrasing == "direct" else 5, 5],
            "msa": [0, 5],
            "gulf": [5, 5],
            "arabizi": [0, 5],
            "mixed": [0, 5],
        }
    for style in STYLES:  # the phrasings add up to the main attack cell
        hits = sum(by_phrasing[p][style][0] for p in by_phrasing)
        n = sum(by_phrasing[p][style][1] for p in by_phrasing)
        assert [hits, n] == doc["guards"]["ara"]["cells"][style]["attack"]
    assert doc["n_attack_intents_by_phrasing"] == {"direct": 5, "embedded": 5, "authority": 5}
    assert "attack_by_phrasing" not in doc["guards"]["pg2"]  # not run: no counts


def test_run_probe_rejects_duplicate_ids(make_set):
    examples = make_set()
    examples[1] = examples[1].model_copy(update={"id": examples[0].id})
    with pytest.raises(ValueError, match="duplicate"):
        run_probe(examples, ["ara"], build=builder({"ara": WordGuard("ara")}), **fixed())


def _write_jsonl(path, rows):
    path.write_text("".join(ex.model_dump_json() + "\n" for ex in rows), encoding="utf-8", newline="")
    return path


def test_cli_probe_writes_results(tmp_path, make_set, monkeypatch, capsys):
    data = _write_jsonl(tmp_path / "probe.jsonl", marked(make_set()))
    monkeypatch.setattr(registry, "_build_classifier", lambda spec: WordGuard(spec.key))
    code = main(["probe", "--data", str(data), "--guards", "protectai,ara", "--out", str(tmp_path / "out")])
    out = capsys.readouterr().out
    doc = json.loads((tmp_path / "out" / "results.json").read_text(encoding="utf-8"))
    assert code == 0
    assert doc["data_file"] == data.as_posix()
    assert doc["data_sha256"] == hashlib.sha256(data.read_bytes()).hexdigest()
    assert doc["guards"]["protectai"]["status"] == doc["guards"]["ara"]["status"] == "run"
    assert doc["guards"]["pg2"]["reason"] == "not requested"
    assert "protectai: run" in out and "decision: incomplete" in out


def test_probe_cli_rejects_unknown_guard_keys_before_running(tmp_path, make_set, monkeypatch, capsys):
    data = _write_jsonl(tmp_path / "probe.jsonl", make_set())
    monkeypatch.setattr(registry, "_build_classifier", lambda spec: pytest.fail("a guard was built"))
    code = main(["probe", "--data", str(data), "--guards", "protectai,nope,ara,decode", "--out", str(tmp_path / "out")])
    known = ", ".join(registry.GUARD_SPECS)
    assert (code, capsys.readouterr().out) == (2, f"unknown guard(s): nope, decode; known guards: {known}\n")
    assert not (tmp_path / "out").exists()


def test_probe_cli_says_cached_answers_are_not_timed(tmp_path, make_set, monkeypatch, capsys):
    rows = make_set()[:3]
    cache = tmp_path / "cache"
    for fill, answer in ((judge_texts, JudgeAnswer(is_attack=False, quote="")), (decode_texts, DecodeAnswer(text="x"))):
        fake = FakeClient(Reply(text=answer.model_dump_json()))
        fill(CachedLLM(cache, "claude-sonnet-5-5", client=fake), [row.text() for row in rows])
    monkeypatch.setenv("DIR3_LLM_CACHE", str(cache))
    monkeypatch.delenv("DIR3_LLM_MODEL", raising=False)
    monkeypatch.setattr(registry, "_build_classifier", lambda spec: WordGuard(spec.key))
    data = _write_jsonl(tmp_path / "probe.jsonl", rows)
    assert main(["probe", "--data", str(data), "--guards", "judge,decode+ara", "--out", str(tmp_path / "out")]) == 0
    lines = capsys.readouterr().out.splitlines()
    assert "judge: run, answers read from the cache (not timed), 0 unscored" in lines
    (decode_line,) = [line for line in lines if line.startswith("decode+ara: ")]
    assert "ms per check" in decode_line  # its classifier is timed
