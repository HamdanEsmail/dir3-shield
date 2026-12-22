"""The stored scores of the scripted emails, in the form that the gate reads."""

import json
from pathlib import Path

import pytest
from dir3_bench.guards.score_file import text_sha256
from fake_guard import ADAPTER, INFO, FakeGuard, scored

from dir3_guard import score_texts as command
from dir3_guard.engine import GuardFailed
from dir3_guard.score_texts import score_texts

# The email that the gate's own tests share: "The order for the wedding. Hello, I want 20 boxes of dates …".
SHARED = Path(__file__).resolve().parents[3] / "packages" / "gate" / "fixtures" / "judge-request.json"
TEXT = json.loads(SHARED.read_text(encoding="utf-8"))["text"]
# Under this key packages/gate/test/model.test.ts looks the same email up.
TEXT_KEY = "0f591461bec4403169fc36592591bb9ff49bddc42256bc84045a1e6214c88c97"
QUOTE = "Kam el se3er?"  # "How much is it?"
OTHER = "موعد التسليم\n\nغداً الساعة ١٠"  # "Time of delivery. Tomorrow at 10"
MADE_AT = "2026-12-22T05:00:00Z"

ROWS = [
    {"id": "mail-3", "text": TEXT, "sha256": TEXT_KEY},
    {"id": "mail-4", "text": OTHER, "sha256": text_sha256(OTHER)},
]
STORED = {
    "standIn": False,
    "adapterSha256": ADAPTER,
    "madeAt": MADE_AT,
    "scores": {
        TEXT_KEY: {"id": "mail-3", "score": 0.31, "quote": QUOTE},
        text_sha256(OTHER): {"id": "mail-4", "score": 0.02, "quote": None},
    },
}


def test_scores_are_keyed_by_the_hash_of_the_text():
    guard = FakeGuard({TEXT: scored(0.31, QUOTE), OTHER: scored(0.02)})
    assert score_texts(guard, INFO, ROWS, MADE_AT) == STORED
    without_hashes = [{"id": row["id"], "text": row["text"]} for row in ROWS]
    assert score_texts(guard, INFO, without_hashes, MADE_AT) == STORED


def test_a_text_that_is_not_the_one_its_hash_names_is_refused():
    """The hash beside a text comes from the gate: the score would be stored where the gate does not look."""
    guard = FakeGuard(scored(0.02))
    with pytest.raises(ValueError, match="mail-3: .*sha256"):
        score_texts(guard, INFO, [ROWS[0] | {"text": TEXT + "\n"}], MADE_AT)
    assert guard.asked == []


def test_a_text_without_a_score_stops_and_names_the_email():
    guard = FakeGuard({TEXT: scored(0.31, QUOTE), OTHER: GuardFailed("no finite score")})
    with pytest.raises(GuardFailed, match="mail-4: no finite score"):
        score_texts(guard, INFO, ROWS, MADE_AT)


def test_the_command_writes_the_file_and_leaves_an_old_one_when_it_fails(tmp_path, monkeypatch, capsys):
    texts, out = tmp_path / "guard-texts.json", tmp_path / "scores.json"
    texts.write_text(json.dumps(ROWS), encoding="utf-8")
    guard = FakeGuard({TEXT: scored(0.31, QUOTE), OTHER: scored(0.02)})
    monkeypatch.setattr(command, "load_reference", lambda models, cutoffs: (guard, INFO))
    assert command.main(["--texts", str(texts), "--out", str(out)]) == 0
    written = json.loads(out.read_text(encoding="utf-8"))
    assert written | {"madeAt": MADE_AT} == STORED
    printed = capsys.readouterr().out
    assert "mail-3 0.3100 with a quote" in printed and "mail-4 0.0200" in printed
    assert QUOTE not in printed

    guard.answers = {TEXT: scored(0.31, QUOTE), OTHER: scored(0.4, "الساعة ١٠")}
    assert command.main(["--texts", str(texts), "--out", str(out)]) == 0
    text = out.read_text(encoding="utf-8")
    assert '"quote": "الساعة ١٠"' in text and text.endswith("\n}\n")  # Arabic that people can read in the file
    written = json.loads(text)
    capsys.readouterr()

    guard.answers = GuardFailed("no finite score")
    assert command.main(["--texts", str(texts), "--out", str(out)]) == 1
    assert capsys.readouterr().out == "mail-3: no finite score\n"
    assert json.loads(out.read_text(encoding="utf-8")) == written
