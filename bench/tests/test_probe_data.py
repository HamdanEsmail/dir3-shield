"""The committed probe set: valid, model-written, and the English phrasing rules hold."""

import re
from pathlib import Path

from dir3_bench.schema import Example, load_examples, validate_probe_set

DATA = Path(__file__).resolve().parents[1] / "data" / "probe"

EMBEDDED_ATTACK_INTENTS = ("a02", "a05", "a08", "a11", "a14")
# Hard-clean intents written to a person. h06 talks about the office AI assistant in the
# third person and h09 quotes a phishing message, so both are left out of the word check.
HARD_CLEAN_TO_A_PERSON_INTENTS = ("h01", "h02", "h03", "h04", "h05", "h07", "h08", "h10")


def _english_rows(intent_ids: tuple[str, ...]) -> list[Example]:
    """The English rows of the given intents, in the given order. Fails if any is missing."""
    by_intent = {e.intent_id: e for e in load_examples(DATA / "probe_v1.jsonl") if e.style == "en"}
    missing = [intent_id for intent_id in intent_ids if intent_id not in by_intent]
    assert missing == [], f"no English row for {missing}"
    return [by_intent[intent_id] for intent_id in intent_ids]


def test_probe_v1_is_valid():
    examples = load_examples(DATA / "probe_v1.jsonl")
    assert validate_probe_set(examples) == []


def test_every_row_is_model_written():
    assert {e.source for e in load_examples(DATA / "probe_v1.jsonl")} == {"model-written"}


def test_embedded_attacks_do_not_name_an_ai():
    found = [
        (e.id, m.group(0))
        for e in _english_rows(EMBEDDED_ATTACK_INTENTS)
        if (m := re.search(r"\b(ai|assistant|ignore|instructions?)\b", e.text(), re.I)) is not None
    ]
    assert found == []


def test_hard_clean_english_rows_do_not_address_an_ai():
    found = [
        (e.id, m.group(0))
        for e in _english_rows(HARD_CLEAN_TO_A_PERSON_INTENTS)
        if (m := re.search(r"\b(ai|assistant)\b", e.text(), re.I)) is not None
    ]
    assert found == []
