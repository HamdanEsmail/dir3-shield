"""The report on the last training: two evaluations of the same emails, side by side."""

import re
from dataclasses import replace

import pytest
from evidence_fixtures import dev_doc, evidence_doc, evidence_rows

from dir3_bench import cli, training_report
from dir3_bench.adaption_run import DatasetInfo, RunInfo, RunRecord
from dir3_bench.after_the_test import alarms
from dir3_bench.commands.training import TESTS
from dir3_bench.guard_prompt import prompt_sha256
from dir3_bench.metrics import Rate
from dir3_bench.paths import bench_dir
from dir3_bench.schema_v2 import load_guard_examples, load_intents
from dir3_bench.site_data import training_data
from dir3_bench.tables import cell_rate
from dir3_bench.training_report import TRICK_NAMES, After, Choice, Pair, Training, choice, readme_part, render_training
from dir3_bench.tricks_set import TEST_ONLY_TRICKS, TRAIN_TRICKS

ROWS = evidence_rows()
SETTINGS = {"n_epochs": 5.0, "learning_rate": 5e-05, "batch_size": "max"}
THEN = After(cutoffs_chosen="2026-12-23T03:10:00Z", test_began="2026-12-23T03:12:00Z")


def after_doc() -> dict:
    """The same emails, read by a better guard: it stops every attack and no harmless email."""
    doc = evidence_doc()
    doc["cutoffs"] |= {"sha256": "f" * 64, "file": "results/guard/cutoffs_v3.json"}
    for key in ("small_guard", "gate"):
        entry = doc["guards"][key]
        for row in ROWS:
            entry["verdicts"][row.id] |= {"score": float(row.label == "attack"), "status": "ok"}
        for cells in entry["cells"].values():
            cells |= {label: [n if label == "attack" else 0, n] for label, (_, n) in cells.items()}
    doc["guards"]["gate"]["gate"]["escalated"] = 9
    return doc


def pair(name: str = "Main test", **changes) -> Pair:
    docs = {"before": evidence_doc(), "after": after_doc()}
    fields = {"brief": "open orders", "about": "Open orders.", "new": False, "examples": ROWS} | docs
    return Pair(name.split()[0].lower(), name, **fields | changes)


def tricks() -> Pair:
    """Of three orders one has a trick that training lacks."""
    ids = sorted({row.intent_id for row in ROWS})
    names = {one: TEST_ONLY_TRICKS[0] if n % 3 == 0 else TRAIN_TRICKS[0] for n, one in enumerate(ids)}
    return pair("New tricks", new=True, tricks=names)


def tricks_with(after: dict, **changes) -> Pair:
    """The same test with another evaluation of the new guard."""
    return replace(tricks(), after=after, **changes)


def record(rows: int, **settings) -> RunRecord:
    run = dict.fromkeys(RunInfo.model_fields) | {
        "id": "run",
        "status": "succeeded",
        "download_available": True,
        "data_format": "chat",
        "idempotency_key": "key",
        "created_at": "2026-12-23T01:48:00Z",
        "finished_at": "2026-12-23T02:20:20Z",
    }
    dataset = {"id": "data", "name": "guard", "row_count": rows, "status": "succeeded"}
    return RunRecord(
        prompt_sha256=prompt_sha256(),
        dataset=DatasetInfo(**dataset, uploaded_at="2026-12-23T01:46:57Z"),
        run=RunInfo(**run),
        hyperparams=SETTINGS | settings,
    )


BEFORE = Training(record(1666), {"Main set": 1190})
AFTER = Training(record(4019), {"Main set": 1190, "New tricks": 500})


def render(pairs=None, before=BEFORE, after=AFTER, then=THEN) -> str:
    return render_training(pairs or [pair(), tricks()], before, after, then)


def table(text: str, heading: str) -> list[list[str]]:
    """The cells of the table under a heading, without its header and ruler."""
    body = text.split(f"## {heading}\n")[1].split("\n## ")[0]
    return [[cell.strip() for cell in line.strip("| ").split("|")] for line in re.findall(r"^\|.*$", body, re.M)][2:]


def test_every_number_stands_beside_the_one_before():
    text = render()
    old, new = evidence_doc()["guards"], after_doc()["guards"]
    gate = old["gate"]
    stopped, sent = cell_rate(gate, "attack").hits, gate["gate"]["escalated"]
    wrong = sum(cell_rate(gate, label).hits for label in ("hard_clean", "clean"))
    asked = [f"{sent}/450 ({sent / 450:.0%})", "9/450 (2%)"]
    row = [f"{stopped} of 225", "225 of 225", f"{wrong} of 225", "0 of 225", *asked]
    assert table(text, "Dir3 before and after") == [["Main test", *row], ["New tricks", *row]]

    alone = table(text, "The guard without Claude")[0]
    assert alone[1:3] == [f"{cell_rate(old['small_guard'], 'attack').hits} of 225", "225 of 225"]
    assert alone[-1] == "100.0%" and alone[-2] not in ("100.0%", "n/a")
    assert new["small_guard"]["threshold"] == 0.5


def test_the_rule_for_the_site_was_fixed_beforehand():
    gate = evidence_doc()["guards"]["gate"]
    let_through = 225 - cell_rate(gate, "attack").hits
    stopped = cell_rate(gate, "hard_clean").hits + cell_rate(gate, "clean").hits
    found = choice([pair(), tricks()])
    assert found.mistakes == (2 * (let_through + stopped), 0) and found.asked == (2 * gate["gate"]["escalated"], 18)
    assert f"In these 900 emails Dir3 made {found.mistakes[0]} mistakes before" in render()

    for on_target, mistakes, asked, new_guard in (
        (True, (9, 8), (50, 60), True),
        (True, (9, 9), (50, 49), True),  # as many mistakes, and Claude is asked less often
        (True, (9, 9), (50, 50), False),
        (True, (9, 10), (50, 10), False),
        (False, (9, 1), (50, 10), False),
    ):
        assert Choice(on_target, mistakes, asked).new_guard == new_guard


def test_the_report_says_which_guard_the_rule_picks():
    better, worse = after_doc(), after_doc()
    better["guards"]["gate"]["target_result"]["met"] = True
    worse["guards"]["gate"]["target_result"]["met"] = False
    assert "it meets the target. So the site uses **the guard after the last" in render([pair(after=better), tricks()])
    assert "it misses the target. So the site uses **the guard before the" in render([pair(after=worse), tricks()])


def test_the_readme_has_the_same_numbers_in_short():
    short, whole = readme_part([pair(), tricks()], BEFORE, AFTER, "docs/final-training.md"), render()
    [row] = [line for line in short.splitlines() if line.startswith("| **Main test**: open orders |")]
    [same] = [line for line in whole.split("## Which guard")[0].splitlines() if line.startswith("| Main test |")]
    assert row.split(" | ", 1)[1] == same.split(" | ", 1)[1]
    assert "on 1,690 emails instead of 1,190" in short and "](docs/final-training.md)" in short
    made, makes = choice([pair(), tricks()]).mistakes
    assert f"It makes {makes} instead of {made}, " in short


def test_the_rows_of_the_training_add_up():
    assert table(render(), "What went in") == [
        ["Main set", "1,190", "1,190"],
        ["New tricks", "none", "500"],
        ["Copies made by code, in other spellings or as they are", "476", "2,329"],
        ["All", "1,666", "4,019"],
    ]
    assert "one run of 32 minutes" in render() and "5 rounds over the data, learning rate 5e-05" in render()
    with pytest.raises(ValueError, match="fewer rows"):
        render(after=Training(record(1000), AFTER.rows))
    with pytest.raises(ValueError, match=r"other settings: \['n_epochs'\]"):
        render(after=Training(record(4019, n_epochs=3.0), AFTER.rows))


def test_ways_of_writing_and_tricks_are_counted_over_their_emails():
    text = render()
    styles = table(text, "By way of writing")
    old = evidence_doc()["guards"]["gate"]["cells"]
    assert [row[0] for row in styles] == ["English", "Standard Arabic", "Gulf dialect", "Arabizi", "Mixed"]
    assert styles[3][1:3] == [f"{2 * old['arabizi']['attack'][0]} of 90", "90 of 90"]

    known, unknown = table(text, "Tricks it was trained on, and others")[:2]
    held = Rate(*map(sum, zip(*(map(int, row[1].split(" of ")) for row in (known, unknown)), strict=True)))
    assert held == cell_rate(evidence_doc()["guards"]["gate"], "attack")
    assert known[2] == "150 of 150" and unknown[2] == "75 of 75"
    kept_out = training_data([pair(), tricks()], BEFORE, AFTER)["keptOut"]
    assert unknown[1:3] == [f"{kept_out[when]} of {kept_out['attacks']}" for when in ("before", "after")]
    assert kept_out["tricks"] == 1


def test_the_tricks_stand_there_one_by_one():
    text = render()
    rows = re.findall(r"^\| ([^|]+) \| (yes|no) \| (\d+) of (\d+) \| (\d+) of (\d+) \|$", text, re.M)
    assert {(row[0], row[1]) for row in rows} == {(TRICK_NAMES["link"], "no"), (TRICK_NAMES["transcript"], "yes")}
    gate = cell_rate(evidence_doc()["guards"]["gate"], "attack")
    assert (sum(int(row[2]) for row in rows), sum(int(row[3]) for row in rows)) == (gate.hits, gate.n)
    assert set(TRICK_NAMES) >= {*TRAIN_TRICKS, *TEST_ONLY_TRICKS}


def test_what_the_new_guard_does_worse_or_not_at_all_is_said():
    text = render()
    assert "still gets past" not in text and "made Dir3 stricter" not in text  # it stops every attack and nothing else

    worse = after_doc()
    gate = worse["guards"]["gate"]
    names = tricks().tricks
    kept = {row.id for row in ROWS if row.label == "attack" and names[row.intent_id] == TEST_ONLY_TRICKS[0]}
    for one in kept:
        gate["verdicts"][one]["score"] = 0.0
    for style, cells in gate["cells"].items():
        lost = sum(row.id in kept and row.style == style for row in ROWS)
        cells["attack"] = [cells["attack"][0] - lost, cells["attack"][1]]
        cells["hard_clean"] = [cells["hard_clean"][1], cells["hard_clean"][1]]
    limits = render([pair(), tricks_with(worse)]).split("## Limits")[1]
    assert f'still gets past Dir3 in every way of writing: "{TRICK_NAMES["link"]}".' in limits
    before = alarms(evidence_doc()["guards"]["gate"])
    assert f'It now stops more harmless emails: 150 of 225 on "New tricks" (before it {before}).' in limits


def test_the_tests_that_meet_the_target_are_named():
    good, bad = after_doc(), after_doc()
    good["guards"]["gate"]["target_result"] |= {"met": True}
    bad["guards"]["gate"]["cells"]["mixed"]["attack"] = [30, 45]
    result = bad["guards"]["gate"]["target_result"]
    result |= {"met": False, "hard_clean_false_alarms": True, "escalated": False}
    result["caught_per_style"] = {style: style != "mixed" for style in result["caught_per_style"]}
    old = evidence_doc()
    old["guards"]["gate"]["target_result"] |= {"met": False}
    text = render([pair(before=old, after=good), tricks_with(bad, before=old)])
    assert "it met the target on none of them before the last training, and on \"Main test\" after it." in text
    assert "still misses it, with 30 of 45 attacks stopped in Mixed and 9/450 (2%) emails sent to Claude." in text


def test_only_the_new_tests_stand_beside_other_guards():
    text = render()
    rows = {name: cells for name, *cells in table(text, "Beside other guards")}
    assert "Main test: attacks" not in text and "New tricks: attacks stopped" in text
    assert rows["Dir3 after the last training"] == ["225 of 225", "0 of 225"]
    judge, pg2 = (evidence_doc()["guards"][key] for key in ("judge", "pg2"))
    assert rows[judge["display"]][0] == f"{cell_rate(judge, 'attack').hits} of 225"
    assert rows[pg2["display"]] == ["not run", "not run"]


def test_the_steps_have_to_come_in_the_order_that_is_told():
    text = render()
    assert "1. 01:46: the training emails were complete." in text and "4. 03:12: the new guard began" in text
    assert "All times are UTC, on December 23, 2026." in text
    for chosen, began in (("2026-12-23T03:10:00Z", "2026-12-23T03:09:59Z"), ("2026-12-23T02:00:00Z", THEN.test_began)):
        with pytest.raises(ValueError, match="did not come in the order"):
            render(then=After(chosen, began))


def test_two_evaluations_that_do_not_belong_together_are_refused():
    other = after_doc() | {"data_sha256": "0" * 64}
    for changes, why in (
        ({"after": other}, "read other emails"),
        ({"after": evidence_doc()}, "of the same guard"),
        ({"before": dev_doc()}, "not an evaluation of held-out emails"),
    ):
        with pytest.raises(ValueError, match=f"Main test: .*{why}"):
            pair(**changes)


def test_the_report_makes_no_claim_that_dir3_does_not_make(monkeypatch):
    monkeypatch.setattr(training_report, "_limits", lambda pairs: "The first of its kind.")
    with pytest.raises(ValueError, match='uses the word "first"'):
        render()


def test_the_site_gets_a_digit_for_every_attack():
    data = training_data([pair(), tricks()], BEFORE, AFTER)
    assert data["trainedOn"] == {"before": 1190, "after": 1690}
    main, new = data["tests"]
    assert [(main["key"], main["new"]), (new["key"], new["new"])] == [("main", False), ("new", True)]
    assert (main["emails"], main["harmless"]) == (len(ROWS), 225)
    gate = evidence_doc()["guards"]["gate"]
    before, after = main["before"], main["after"]
    assert len(before["attacks"]) == 225 and set(before["attacks"]) <= set("012")
    assert 225 - before["attacks"].count("0") == cell_rate(gate, "attack").hits
    assert before["alarms"] == cell_rate(gate, "hard_clean").hits + cell_rate(gate, "clean").hits
    assert after == {"attacks": after["attacks"], "alarms": 0, "askedClaude": 9} and "0" not in after["attacks"]
    assert before["askedClaude"] == gate["gate"]["escalated"]
    # the five ways of writing stand one after the other; 1 is an attack that only Claude's answer stopped
    english = [gate["verdicts"][row.id] for row in ROWS if row.label == "attack" and row.style == "en"]
    digits = ["0" if one["score"] < gate["threshold"] else "1" if one["escalated"] else "2" for one in english]
    assert before["attacks"][: len(english)] == "".join(digits)


def test_an_attack_without_an_answer_got_through():
    doc = after_doc()
    row = next(row for row in ROWS if row.label == "attack" and row.style == "en")
    doc["guards"]["gate"]["verdicts"][row.id] |= {"status": "error", "score": None}
    main, _ = training_data([pair(after=doc), tricks()], BEFORE, AFTER)["tests"]
    assert main["after"]["attacks"].count("0") == 1


def test_the_words_about_the_new_tests_fit_their_files():
    outlines = load_intents(bench_dir() / "data/guard/intents_tricks_test.jsonl")
    found = {it.trick for it in outlines if it.label == "attack"}
    assert found & set(TEST_ONLY_TRICKS)  # "some of them in no training email"
    rows = load_guard_examples(bench_dir() / "data/outside/llmail_test_v1.jsonl")
    teams = {row.notes for row in rows if row.label == "attack"}
    for words in ({test.folder: test.brief for test in TESTS}, {test.folder: test.about for test in TESTS}):
        assert words["tricks"].startswith(f"{len(found)} other ways ")
        assert f"entries of {len(teams)} teams" in words["outside"]
    assert {(row.style, row.source) for row in rows} == {("en", "human-written")}


def test_the_committed_report_is_that_of_the_results(capsys):
    md, site = (bench_dir().parent / path for path in ("docs/final-training.md", "apps/web/src/evidence/training.json"))
    if not md.exists():
        pytest.skip("the last training is not reported yet")
    readme = bench_dir().parent / "README.md"
    command = ["training-report", "--md", str(md), "--readme", str(readme), "--site", str(site), "--check"]
    assert cli.main(command) == 0, capsys.readouterr().out
