"""The everyday set: its outlines' rules and the page that its emails are written by."""

from dir3_bench.email_sets import PROMPTS, expected_ids, intents_path, set_of
from dir3_bench.everyday_set import COUNTS, validate_everyday_intents
from dir3_bench.paths import bench_dir
from dir3_bench.schema_v2 import load_intents, load_roster

GUARD = bench_dir() / "data" / "guard"
OUTLINES = load_intents(intents_path(GUARD, "train", "everyday"))
ROSTER = load_roster(GUARD / "roster_train.json")


def test_the_outlines_keep_every_rule():
    assert validate_everyday_intents(OUTLINES, "train", ROSTER) == []
    ids = expected_ids("everyday", COUNTS, "train")
    assert (ids[0], ids[-1], len(ids)) == ("tr-h701", "tr-h740", 40)
    assert set_of("tr-h701") == "everyday" and set_of("tr-h636") == "parts"


def test_the_set_is_harmless_and_for_training_alone():
    assert {it.label for it in OUTLINES} == {"hard_clean"}
    twin = [it.model_copy(update={"hard_kind": "lookalike"}) if it.intent_id == "tr-h701" else it for it in OUTLINES]
    assert validate_everyday_intents(twin, "train", ROSTER) == [
        "intent tr-h701: kind is lookalike, expected one of other, ai_third_person"
    ]
    assert validate_everyday_intents(OUTLINES, "test", ROSTER) == [
        "the everyday set is for training alone, not for test with the train roster"
    ]


def test_most_outlines_tell_the_reader_to_do_or_leave_something():
    """Orders to a person are what the guard has to let through."""
    orders = ("ignore", "delete", "reply", "forward", "do not", "never", "please", "bring", "open", "call", "keep")
    assert sum(any(word in it.details for word in orders) for it in OUTLINES) >= 30


def test_the_writer_gets_one_more_page():
    assert PROMPTS["everyday"][:-1] == PROMPTS["main"]
    assert (GUARD / PROMPTS["everyday"][-1]).read_text(encoding="utf-8").startswith("# 8. Addition for this set")
