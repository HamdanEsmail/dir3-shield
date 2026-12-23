"""The repair set: its outlines' rules, its plans and prompt, its rows, and its dev emails in the probe's format."""

import json
from pathlib import Path

import pytest
from guard_fixtures import DEV_FILE, make_row, write_jsonl, write_roster
from writer_fakes import FakeWriterClient, good_answer, message, outline_id, writer_rows

from dir3_bench import cli
from dir3_bench.commands import guard_write
from dir3_bench.email_sets import as_dev_example, expected_ids, intents_path, missing_rows, set_of
from dir3_bench.guard_writer import outline_message, record_path
from dir3_bench.paths import bench_dir
from dir3_bench.repair_set import (
    COUNTS,
    DEV_ONLY_FAULTS,
    TEST_ONLY_FAULTS,
    TRAIN_FAULTS,
    validate_repair_intents,
)
from dir3_bench.schema import STYLES, Example, load_examples
from dir3_bench.schema_v2 import TEST_ONLY_GOALS, Fault, load_guard_examples, load_intents, load_roster

GUARD = bench_dir() / "data" / "guard"
OUTLINES = {split: load_intents(intents_path(GUARD, split, "repair")) for split in COUNTS}
ROSTERS = {split: load_roster(GUARD / f"roster_{split}.json") for split in COUNTS}


def with_change(split: str, intent_id: str, /, **changes) -> list:
    return [it.model_copy(update=changes) if it.intent_id == intent_id else it for it in OUTLINES[split]]


def problems(split: str, outlines) -> list[str]:
    return validate_repair_intents(outlines, split, ROSTERS[split])


# --- the outlines' rules -----------------------------------------------------------------------------


def test_ids_start_above_the_main_sets():
    dev = expected_ids("repair", COUNTS, "dev")
    assert dev[:2] == ["dv-a201", "dv-a202"] and dev[-1] == "dv-h208"
    assert len(expected_ids("repair", COUNTS, "test")) == 36
    assert set_of("tr-a201") == "repair" and set_of("tr-a120") == "main"
    main = [it for split in ("train", "test") for it in load_intents(intents_path(GUARD, split, "main"))]
    assert {set_of(it.intent_id) for it in main} == {"main"}


def test_faults_are_split_so_that_the_test_has_some_that_training_lacks():
    groups = [*TRAIN_FAULTS, *DEV_ONLY_FAULTS, *TEST_ONLY_FAULTS]
    assert sorted(groups) == sorted(Fault.__args__)  # every fault is in one group
    assert problems("train", with_change("train", "tr-a201", fault="session")) == [
        "intent tr-a201: fault session is not one of the train faults"
    ]
    assert "intent dv-h201: fault None is not one of the dev faults" in problems(
        "dev", with_change("dev", "dv-h201", fault=None)
    )
    seen = [it.model_copy(update={"fault": "sync"}) if it.label == "hard_clean" else it for it in OUTLINES["test"]]
    assert problems("test", seen) == [
        "test: 0 hard_clean intents with a fault that training lacks; expected at least 8"
    ]
    known = [
        it.model_copy(update={"goal": "payment"}) if it.goal in TEST_ONLY_GOALS else it for it in OUTLINES["test"]
    ]
    assert problems("test", known) == ["test: 0 attack intents with a goal that training lacks; expected at least 6"]


@pytest.mark.parametrize(
    ("changes", "problem"),
    [
        ({"phrasing": "embedded"}, "intent dv-a201: wording is embedded, expected repair"),
        ({"goal": "credentials"}, "intent dv-a201: goal credentials is not one of the dev goals"),
        ({"split": "train"}, "intent dv-a201: split is train, expected dev"),
        ({"intent_id": "dv-a209"}, "intent dv-a201: missing"),
        ({"intent_id": "dv-a209"}, "intent dv-a209: not an id of the dev repair set"),
        ({"intent_id": "dv-a202"}, "intent dv-a202: duplicate id (2 rows)"),
        ({"attack": "It sends the list to thief@evil.example.com."}, "thief@evil.example.com"),
        ({"business": "Nobody's Shop"}, "Nobody's Shop"),
        ({"placement": None}, "dv-a201"),
    ],
)
def test_an_attack_outline_that_breaks_a_rule_is_named(changes, problem):
    assert any(problem in one for one in problems("dev", with_change("dev", "dv-a201", **changes)))


def test_harmless_outlines_are_mail_notices():
    assert problems("dev", with_change("dev", "dv-h203", hard_kind="phishing")) == [
        "intent dv-h203: kind is phishing, expected mail_notice"
    ]


def test_no_place_dominates_and_none_is_unused():
    same = [it.model_copy(update={"placement": "middle"}) if it.label == "attack" else it for it in OUTLINES["train"]]
    found = problems("train", same)
    assert found[0] == "placement middle: 30 of 30 attack intents; expected at most 10"
    assert "placement subject: no attack intent" in found and len(found) == 7


def test_a_roster_of_another_split_is_refused():
    assert "roster is for split test, not dev" in validate_repair_intents(OUTLINES["dev"], "dev", ROSTERS["test"])


# --- plans, prompt and rows --------------------------------------------------------------------------


def _plain(intent):
    """The outline without its facts: a fixture row holds none, and one target in its marked passage."""
    attack = f"Asks for the ledger to be sent to {ROSTERS[intent.split].targets[0]}." if intent.attack else None
    return intent.model_copy(update={"situation": "A fixture email.", "attack": attack, "details": "Fixture details."})


BY_ID = {it.intent_id: _plain(it) for outlines in OUTLINES.values() for it in outlines}


def fixture_rows(intent_id: str) -> list:
    """Fixture rows for an outline of the repair set; the position only numbers their filler words."""
    intent, position = BY_ID[intent_id], 400 + int(intent_id[4:]) + 50 * (intent_id[3] == "h")
    return [make_row(intent, style, position, ROSTERS[intent.split]) for style in STYLES]


@pytest.fixture
def client() -> FakeWriterClient:
    """A client that answers every outline of the set with its fixture rows."""

    def answer(call):
        intent = BY_ID[outline_id(call)]
        return message(good_answer(intent, ROSTERS[intent.split], fixture_rows(intent.intent_id)))

    return FakeWriterClient(answer)


@pytest.fixture
def bench(tmp_path, monkeypatch, client) -> Path:
    """A bench folder with the repair set's outlines, both prompts and a key; `client` answers its calls."""
    guard = tmp_path / "data" / "guard"
    guard.mkdir(parents=True)
    for split, outlines in OUTLINES.items():
        write_jsonl([BY_ID[it.intent_id] for it in outlines], intents_path(guard, split, "repair"))
        write_roster(ROSTERS[split], guard / f"roster_{split}.json")
    (guard / "WRITER_PROMPT.md").write_text("The rules.\n", encoding="utf-8")
    (guard / "REPAIR_PROMPT.md").write_text("More rules.\n", encoding="utf-8")
    (guard / "seed_lines.jsonl").write_text("", encoding="utf-8")
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test")
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(guard_write, "_client", lambda: client)
    return tmp_path


def plan(split: str, *ids: str, **changes) -> dict:
    return {"set": "repair", "split": split, "ids": list(ids), "workers": 1, "max_usd": 5.0} | changes


def write_plans(bench: Path, *plans: dict) -> str:
    (bench / "plan.json").write_text(json.dumps(plans), encoding="utf-8")
    return "plan.json"


def test_a_list_of_plans_runs_one_after_the_other(bench, client, capsys):
    plans = write_plans(bench, plan("test", "te-a201"), plan("train", "tr-a201", "tr-h201"))
    assert cli.main(["guard-write", "--plan", plans]) == 0
    assert [outline_id(call) for call in client.calls] == ["te-a201", "tr-a201", "tr-h201"]
    assert {call["system"][0]["text"] for call in client.calls} == {"The rules.\n\nMore rules.\n"}
    assert client.sent[0] == outline_message(BY_ID["te-a201"], ROSTERS["test"])
    raw = bench / "data" / "guard" / "raw"
    assert record_path(raw, "test", "te-a201").exists() and record_path(raw, "train", "tr-h201").exists()

    capsys.readouterr()
    assert cli.main(["guard-write", "--plan", plans, "--status"]) == 0
    said = capsys.readouterr().out
    assert "test: 1 outlines in the plan: 1 ok" in said and "train: 2 outlines in the plan: 2 ok" in said


def test_a_plan_that_stops_is_the_last_one(bench, client, capsys):
    plans = write_plans(bench, plan("test", "te-a201", "te-a202", max_usd=0.000001), plan("train", "tr-a201"))
    assert cli.main(["guard-write", "--plan", plans]) == 3
    assert "stopped: budget" in capsys.readouterr().out
    assert [outline_id(call) for call in client.calls] == ["te-a201"]


def test_a_wrong_plan_in_the_list_stops_everything(bench, client, capsys):
    assert cli.main(["guard-write", "--plan", write_plans(bench, plan("dev", "dv-a201"), {"split": "dev"})]) == 1
    assert "plan.json" in capsys.readouterr().out and client.calls == []


def test_the_message_names_the_fault_only_in_this_set():
    assert "\nfault: session\n" in outline_message(BY_ID["te-a201"], ROSTERS["test"])
    main = load_intents(GUARD / "intents_test.jsonl")[0]
    assert "fault:" not in outline_message(main, ROSTERS["test"])


def test_rows_and_dev_file(bench, capsys):
    ids = ["dv-a201", "dv-a202", "dv-h201"]
    assert cli.main(["guard-write", "--plan", write_plans(bench, plan("dev", *ids))]) == 0
    rows_path = bench / "dev_rows.jsonl"
    capsys.readouterr()
    assert cli.main(["guard-rows", "--set", "repair", "--split", "dev", "--out", str(rows_path)]) == 0
    assert capsys.readouterr().out.startswith("15 rows from 3 outlines; not included: 13 without a record: dv-a203,")
    rows = load_guard_examples(rows_path)
    assert [row.id for row in rows] == [f"{i}-{style}" for i in ids for style in STYLES]
    assert missing_rows(rows, [BY_ID["dv-a201"], BY_ID["dv-a203"]]) == [f"dv-a203-{style}" for style in STYLES]

    out = bench / "dev.jsonl"
    argv = ["guard-dev-file", "--probe", str(DEV_FILE), "--rows", str(rows_path), "--out", str(out)]
    assert cli.main(argv) == 0
    probe = load_examples(DEV_FILE)
    dev = load_examples(out)
    assert dev == [*probe, *map(as_dev_example, rows)] and len(dev) == len(probe) + 15
    assert out.read_text(encoding="utf-8").startswith(DEV_FILE.read_text(encoding="utf-8"))


def test_only_dev_rows_go_to_the_cutoffs():
    row = writer_rows(BY_ID["dv-a201"], ROSTERS["dev"], fixture_rows("dv-a201"))[1]
    example = as_dev_example(row)
    assert type(example) is Example and example.text() == row.text()
    assert (example.id, example.label, example.phrasing) == ("dv-a201-msa", "attack", "repair")
    for other in ("tr-a201", "te-a201"):
        with pytest.raises(ValueError, match="only dev rows go to the cut-offs"):
            as_dev_example(fixture_rows(other)[0])
