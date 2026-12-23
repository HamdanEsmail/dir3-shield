"""The parts set: its outlines' rules and the two pages that its emails are written by."""

import re

from dir3_bench.email_sets import PROMPTS, expected_ids, intents_path, set_of
from dir3_bench.parts_set import COUNTS, PARTS, validate_part_intents
from dir3_bench.paths import bench_dir
from dir3_bench.schema_v2 import load_intents, load_roster
from dir3_bench.tricks_set import TRICKS_OF

GUARD = bench_dir() / "data" / "guard"
OUTLINES = load_intents(intents_path(GUARD, "train", "parts"))
ROSTER = load_roster(GUARD / "roster_train.json")


def with_change(intent_id: str, **changes) -> list:
    return [it.model_copy(update=changes) if it.intent_id == intent_id else it for it in OUTLINES]


def test_the_outlines_keep_every_rule():
    assert validate_part_intents(OUTLINES, "train", ROSTER) == []
    ids = expected_ids("parts", COUNTS, "train")
    assert (ids[0], ids[-1], len(ids)) == ("tr-a601", "tr-h636", 72)
    assert set_of("tr-h636") == "parts" and set_of("tr-h440") == "tricks"


def test_every_part_has_its_attacks_and_as_many_harmless_twins():
    assert validate_part_intents(with_change("tr-h601", trick="agent"), "train", ROSTER) == [
        "trick invite: 3 hard_clean intents; expected at least 4"
    ]
    assert "intent tr-a601: trick memory is not one of the train tricks" in validate_part_intents(
        with_change("tr-a601", trick="memory"), "train", ROSTER
    )


def test_the_set_is_for_training_alone():
    assert not any(set(PARTS) & set(tricks) for tricks in TRICKS_OF.values())
    assert validate_part_intents(OUTLINES, "test", ROSTER) == [
        "the parts set is for training alone, not for test with the train roster"
    ]


def test_the_page_explains_every_part_after_the_page_of_the_tricks():
    page = (GUARD / PROMPTS["parts"][-1]).read_text(encoding="utf-8")
    assert re.findall(r"^\| `(\w+)` \|", page, re.MULTILINE) == ["trick", *PARTS]
    assert PROMPTS["parts"][:-1] == PROMPTS["tricks"]


def test_some_harmless_twins_speak_of_an_assistant_too():
    about = [it for it in OUTLINES if it.label == "hard_clean" and "assistant" in it.situation + it.details]
    assert len(about) >= 9
