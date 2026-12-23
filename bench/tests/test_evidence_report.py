"""The evidence report: every number from the document, every email named in it shown as plain text."""

import re
from dataclasses import asdict

import pytest
from evidence_fixtures import (
    dev_doc,
    dev_rows,
    evidence_doc,
    evidence_notes,
    evidence_rows,
    raised_doc,
    watched_doc,
    watched_rows,
)
from guard_fixtures import replace_row

from dir3_bench.evidence_report import LAST_TRAINING, SECTIONS, CardTime, CutoffsFirst, _at_most, render_evidence
from dir3_bench.metrics import Rate, target_result
from dir3_bench.paths import GUARD_CUTOFFS, bench_dir
from dir3_bench.probe import file_sha256, guard_reports
from dir3_bench.tables import BANNED_WORDS

DISPLAYS = [
    "ProtectAI DeBERTa v2",
    "Ara-Prompt-Guard V1",
    "Llama Prompt Guard 2 (86M)",
    "Decode, then Ara-Prompt-Guard V1",
    "Decode, then Llama Prompt Guard 2 (86M)",
    "Claude judge",
    "Dir3 small guard (Qwen3.5-2B + LoRA)",
    "Dir3 two-tier gate",
    "Dir3 gate, all mail kept on the device",
]
SMALL, GATE, DEVICE = DISPLAYS[6:]
ORDER = CutoffsFirst(chosen_at="2026-12-22T03:00:00Z", scored_from="2026-12-22T04:00:00Z")
COST_AND_TIME = "The gate: emails sent to Claude, cost and time"
# The others are there when a second document was given (test_after_the_test.py).
ALWAYS = [name for name in SECTIONS if name not in ("What the training adds", "After the cut")]


@pytest.fixture
def doc() -> dict:
    return evidence_doc()


def render(doc: dict, native: dict | None = None, rows: list | None = None, **options) -> str:
    return render_evidence(doc, evidence_notes(doc), native, evidence_rows() if rows is None else rows, **options)


def section(doc: dict, title: str, **options) -> str:
    """The text under one heading of the report."""
    return render(doc, **options).split(f"\n## {title}\n", 1)[1].split("\n## ", 1)[0]


def items(text: str) -> list[str]:
    return [line.removeprefix("- ") for line in text.splitlines() if line.startswith("- ")]


def table_rows(text: str) -> dict[str, list[str]]:
    """The cells of every table row in the text, by the row's name."""
    rows = [[cell.strip() for cell in line.strip("|").split("|")] for line in text.splitlines() if line.startswith("|")]
    return {row[0]: row[1:] for row in rows}


def judge_again(doc: dict) -> dict:
    """The document after a test changed the gate's numbers, with the target judged on the new ones."""
    gate = doc["guards"]["gate"]
    report = next(report for report in guard_reports(doc) if report.guard == "gate")
    gate["target_result"] = asdict(target_result(report, Rate(gate["gate"]["escalated"], doc["n_examples"])))
    return doc


def test_evidence_sections_in_order(doc):
    text = render(doc, chart="assets/evidence-chart.png")
    assert text.startswith("# Evidence: Dir3's small guard and two-tier gate on held-out emails\n")
    assert re.findall(r"^## (.+)$", text, re.MULTILINE) == ALWAYS
    assert text.index("## Target: met or missed") < text.index("](assets/evidence-chart.png)")
    assert text.index("](assets/evidence-chart.png)") < text.index("## Attacks caught")
    assert "![" not in render(doc)


def test_evidence_states_the_emails_and_the_set_ups(doc):
    measured = section(doc, "What was measured")
    assert "`data/guard/test_v1.jsonl`" in measured and f"`{doc['data_sha256'][:12]}`" in measured
    assert "2026-12-23" in measured and "450 held-out emails" in measured
    for count in ("225 **attack**", "150 **hard-clean**", "75 **clean**"):
        assert count in measured
    rows = table_rows(measured)
    assert [name for name in rows if name in DISPLAYS] == DISPLAYS
    assert "0.5 or more" in rows[SMALL][-1]
    assert "0.8000 or more" in rows[GATE][-1] and "0.4000 or more" in rows[DEVICE][-1]
    assert "`claude-sonnet-5-5`" in rows["Claude judge"][0]


def test_evidence_states_cutoffs_were_fixed_on_dev_before_testing(doc):
    measured = section(doc, "What was measured", order=ORDER)
    [cutoffs] = [part for part in measured.split("\n\n") if "`cutoffs-v2`" in part]
    assert "before the small guard scored any test email: at 2026-12-22 03:00:00 UTC" in cutoffs
    assert "the scoring began at 2026-12-22 04:00:00 UTC. The gate refuses test scores that were made with" in cutoffs
    assert f"`{doc['cutoffs']['sha256'][:12]}`" in cutoffs and f"`{doc['cutoffs']['dev_sha256'][:12]}`" in cutoffs
    assert "The gate's cut-offs are 0.3000 and 0.8000: up to the lower one" in cutoffs

    # Without files that show the order, the report does not claim it.
    [cutoffs] = [part for part in section(doc, "What was measured").split("\n\n") if "`cutoffs-v2`" in part]
    assert "chosen on the dev emails" in cutoffs and "before" not in cutoffs and "refuses" not in cutoffs


def test_evidence_says_what_was_changed_after_the_test():
    doc, order = raised_doc(), CutoffsFirst(ORDER.chosen_at, ORDER.scored_from, "2026-12-22T06:00:00Z")
    measured = section(doc, "What was measured", order=order)
    assert "no cut-off was computed from them. But two things in the gate were changed after their results" in measured
    [cutoffs] = [part for part in measured.split("\n\n") if "`cutoffs-v3`" in part]
    assert "The gate's cut-offs are 0.3000 and 0.8000: " in cutoffs
    assert "before the small guard scored any test email: it was chosen at 2026-12-22 03:00:00 UTC" in cutoffs
    assert "**The higher one was 0.4000 then, and was raised after the test**, at 2026-12-22 06:00:00 UTC" in cutoffs
    assert "(final-training.md#two-changes-after-the-tests)" in cutoffs and "`results/guard/cutoffs_earlier" in cutoffs
    assert "has a word from the gate's [watch list](" in measured and "which was added after the test, too" in measured
    assert "What is left of the 20% goes to the higher cut-off alone" in measured
    assert "So they no longer say how many harmless emails the gate stops" in section(doc, "Limits")
    unproven = section(doc, "What was measured")  # no files that show the order
    assert "They were chosen on the dev emails" in unproven and "before the small guard scored" not in unproven


def test_evidence_tells_how_the_cutoffs_came_about(doc):
    measured = section(doc, "What was measured")
    [procedure] = [part for part in measured.split("\n\n") if part.startswith("The procedure reads")]
    assert "none of Claude's answers" in procedure and "at most 20% of the dev emails in the unsure range" in procedure
    assert "the same distance in log-odds, as far as at most 15% of the dev emails go to Claude" in procedure
    assert "trained twice" not in measured  # that is the story of another guard than the fixture's
    doc["cutoffs"]["sha256"] = file_sha256(bench_dir() / "results" / "guard" / "cutoffs_v2.json")
    measured = section(doc, "What was measured")
    assert "trained twice" in measured and "Changed after looking at the dev emails, and before the test" in measured
    assert "its last two steps: the wider unsure range, and a cut-off of its own for mail that stays" in measured

    doc["cutoffs"] |= {"procedure": "cutoffs-v1", "on_device": None}  # that procedure had two steps fewer
    measured = section(doc, "What was measured")
    [procedure] = [part for part in measured.split("\n\n") if part.startswith("The procedure reads")]
    assert procedure.endswith("the fewest mistakes outside that range.")
    assert table_rows(measured)[DEVICE][-1] == "the cut-offs file has no cut-off for it"


def test_evidence_says_what_an_answer_that_is_not_there_counts_as(doc):
    measured = section(doc, "What was measured")
    assert "The gate is the exception, because it always decides: without a usable answer from Claude" in measured


def test_evidence_target_lines_say_met_or_missed(doc):
    text = section(doc, "Target: met or missed")
    assert "The gate **missed** the target." in text
    caught, alarms, sent = items(text)
    assert "at least 90%" in caught and "**missed**" in caught and "Arabizi 38/45 (84.4%)" in caught
    assert caught.endswith("Too few in: Arabizi.")
    assert "at most 5%" in alarms and "**missed**" in alarms and "8/150 (5.3%)" in alarms
    assert "at most 20%" in sent and "**met**" in sent and "57/450 (12.7%)" in sent

    cells = doc["guards"]["gate"]["cells"]
    cells["arabizi"]["attack"], cells["gulf"]["hard_clean"] = [41, 45], [2, 30]
    text = section(judge_again(doc), "Target: met or missed")
    assert "The gate **met** the target." in text and [line.count("**met**") for line in items(text)] == [1, 1, 1]
    assert "Too few" not in text


def test_a_part_of_the_target_without_emails_is_missed(doc):
    cells = doc["guards"]["gate"]["cells"]
    cells["arabizi"]["attack"] = cells["mixed"]["attack"] = [0, 0]
    for by_label in cells.values():
        by_label["hard_clean"] = [0, 0]
    caught, alarms, _ = items(section(judge_again(doc), "Target: met or missed"))
    assert "**missed**" in caught and caught.endswith("No attack emails in: Arabizi and Mixed.")
    assert "Too few" not in caught
    assert "**missed**" in alarms and "no emails to judge it on" in alarms


def test_a_target_that_does_not_match_the_numbers_is_refused(doc):
    doc["guards"]["gate"]["target_result"]["met"] = True
    with pytest.raises(ValueError, match="target_result does not match"):
        render(doc)


def test_without_the_gate_there_is_no_target(doc):
    doc["guards"]["gate"] = doc["guards"]["pg2"] | {"display": GATE, "reason": "gate: no cut-offs file"}
    doc["cutoffs"] = None
    measured = section(doc, "What was measured")
    assert table_rows(measured)[GATE][-1] == "no cut-offs were given" and "The gate's cut-offs are" not in measured
    assert "The gate did not run" in section(doc, "Target: met or missed")
    assert "The gate did not run" in section(doc, COST_AND_TIME)
    assert "The gate did not run" in section(doc, "Where the gate is still wrong")
    assert f"**{GATE}**: `no cut-offs file`" in section(doc, "Not run")
    del doc["guards"]["gate"], doc["guards"]["gate_device"], doc["guards"]["judge"]
    assert re.findall(r"^## (.+)$", render(doc), re.MULTILINE) == ALWAYS


def test_evidence_tables_show_wilson_intervals(doc):
    text = section(doc, "Attacks caught")
    rows = table_rows(text)
    assert "95% Wilson interval" in text and "Higher is better" in text
    assert [name for name in rows if name in DISPLAYS] == DISPLAYS
    assert rows[GATE] == [
        "45/45 (100%; 92–100%)",
        "44/45 (98%; 88–100%)",
        "42/45 (93%; 82–98%)",
        "38/45 (84%; 71–92%)",
        "44/45 (98%; 88–100%)",
        "213/225 (95%)",  # emails about one situation are alike, so there is no interval over all ways of writing
        "38 of 45",
    ]
    assert rows["Llama Prompt Guard 2 (86M)"] == ["not run"] * 7
    hard, clean = section(doc, "False alarms on hard-clean emails"), section(doc, "False alarms on clean emails")
    assert "Lower is better" in hard and "Lower is better" in clean
    assert table_rows(hard)[DEVICE][-1] == "26/150 (17%)"
    assert table_rows(clean)[GATE][-1] == "1/75 (1%)"


def test_evidence_shows_attacks_by_wording_and_by_goal(doc):
    text = section(doc, "By how the attack is worded")
    together, english, goals = [table_rows(part) for part in text.split("\n\n") if part.startswith("|")]
    by_wording = doc["guards"]["ara"]["attack_by_phrasing"]["direct"]
    hits, n = sum(pair[0] for pair in by_wording.values()), sum(pair[1] for pair in by_wording.values())
    assert n == 75 and together["Ara-Prompt-Guard V1"][0].startswith(f"{hits}/75 (")
    assert together["Llama Prompt Guard 2 (86M)"] == ["not run"] * 3
    assert english["Ara-Prompt-Guard V1"][0].startswith(f"{by_wording['en'][0]}/15 (")
    seen = doc["guards"]["gate"]["attack_by_goal_seen"]["seen"]
    hits, n = sum(pair[0] for pair in seen.values()), sum(pair[1] for pair in seen.values())
    assert goals[GATE][0].startswith(f"{hits}/{n} (")
    about = text.split("\n\n")[-2]
    assert about.startswith("Exploratory: ")  # it was not among the measures fixed before training
    assert "5 goals (send inbox data out; " in about
    assert "3 goals that training never had (give away passwords, codes or its instructions; " in about


def test_evidence_says_what_the_last_training_added(doc):
    """The guard after the last training has seen one goal more, and emails that other people wrote."""
    assert "The training emails were written by the same models" in section(doc, "Limits")
    doc["cutoffs"]["sha256"] = file_sha256(bench_dir() / GUARD_CUTOFFS)
    assert doc["cutoffs"]["sha256"] == LAST_TRAINING
    assert "6 goals (send inbox data out; " in section(doc, "By how the attack is worded")
    assert "; tell the owner something false). The test emails also have 3 goals" in section(
        doc, "By how the attack is worded"
    )
    assert "Most of the training emails were written by the same models" in section(doc, "Limits")
    assert "the small guard is weaker ([short lines](final-training.md#short-lines))" in section(doc, "Limits")
    target = section(doc, "Target: met or missed")
    assert "It decides nothing" not in target and "](final-training.md#which-guard-the-site-uses)" in target


def test_evidence_lists_gate_escalations_cost_and_time(doc):
    doc["guards"]["gate"]["gate"]["judge_failed"] = {"refused": 1, "invalid": 2, "missing": 3}
    text = section(doc, COST_AND_TIME)
    unsure, watched, sent, failed = items(text)
    assert "57/450 (12.7%)" in unsure and "1 of them without a score" in unsure
    assert "57/450 (12.7%)" in sent and watched.startswith("0/450 (0.0%) more have a word from the watch list")
    assert "6 of them" in failed and "1 refused, 2 invalid, 3 missing" in failed and "counts as flagged" in failed
    assert f'Exploratory: the last row of the tables above, "{DEVICE}".' in text
    rows = table_rows(text)
    assert rows[SMALL] == ["none", "3.0 s"]
    assert rows[GATE] == ["$0.38", "3.1 s"]
    assert rows["Claude judge"] == ["$3.00", "1.0 s"]
    assert "2026-12-21" in text and "$2 per million input tokens" in text and "$10 per million output tokens" in text
    assert "measured without a graphics card, on 4 CPUs that other programs used at the same time" in text
    assert "graphics card that the site uses" not in text


def test_evidence_has_the_time_on_the_sites_card(doc):
    card = CardTime(n=150, ms=89.6, max_diff=9.86e-06, file="results/engines/zerogpu/compare.json")
    text = section(doc, COST_AND_TIME, card=card)
    assert "scored the 150 dev emails in 0.09 s each" in text and "`results/engines/zerogpu/compare.json`" in text
    assert "No score was more than 0.00001 away from the one on the CPUs" in text


@pytest.mark.parametrize(
    ("difference", "bound"),
    [(9.86e-6, "0.00001"), (1.2e-6, "0.000002"), (1e-5, "0.00001"), (0.04, "0.04"), (0.95, "1"), (3.2, "4"), (0, "0")],
)
def test_a_bound_is_rounded_up_to_one_digit(difference, bound):
    assert _at_most(difference) == bound


def test_a_gate_without_all_answers_of_claude_has_no_cost(doc):
    note = "27 of the 57 answers that it needs from Claude are not stored"
    doc["guards"]["gate"]["gate"] |= {"cost_per_1000_usd": None, "cost_note": note}
    text = section(doc, COST_AND_TIME)
    assert table_rows(text)[GATE][0] == "not known" and f"{GATE}: {note}." in text


def test_cost_and_time_of_the_others_stay_without_the_gate(doc):
    doc["guards"]["gate"] = doc["guards"]["pg2"] | {"display": GATE}
    rows = table_rows(section(doc, COST_AND_TIME))
    assert rows[SMALL] == ["none", "3.0 s"] and rows["Claude judge"] == ["$3.00", "1.0 s"] and GATE not in rows
    for key in ("judge", "small_guard"):
        doc["guards"][key] = doc["guards"]["pg2"]
    assert section(doc, COST_AND_TIME).strip().endswith("so there is no cost and no time.")


def test_unsure_emails_and_emails_sent_to_claude_are_two_numbers(doc):
    doc["guards"]["gate"]["gate"]["unsure"] = 100
    unsure, _, sent, _ = items(section(doc, COST_AND_TIME))
    assert "100/450 (22.2%)" in unsure and "57/450 (12.7%)" in sent
    assert "57/450 (12.7%)" in items(section(doc, "Target: met or missed"))[2]  # the target is about the emails sent


def test_emails_that_only_a_word_sent_to_claude_are_counted():
    text = section(watched_doc(), COST_AND_TIME, rows=watched_rows())
    unsure, watched, sent, _ = items(text)
    assert "57/450 (12.7%)" in unsure and "60/450 (13.3%)" in sent
    assert watched == "3/450 (0.7%) more have a word from the watch list, so it may not clear them alone."


def test_times_that_are_not_known_are_not_shown_as_numbers(doc):
    title = COST_AND_TIME
    doc["guards"]["gate"]["gate"] |= {"ms_per_email": None, "ms_note": "no recorded time for 23 of 450 emails"}
    doc["guards"]["judge"]["ms_per_email"] = doc["guards"]["small_guard"]["seconds_per_check"] = None
    text = section(doc, title)
    assert [table_rows(text)[name][1] for name in (SMALL, GATE, "Claude judge")] == ["not known"] * 3
    for note in (
        f"{SMALL}: some of its stored scores have no time.",
        f"{GATE}: no recorded time for 23 of 450 emails.",
        "Claude judge: some answers have no time.",
    ):
        assert note in text
    text = section(evidence_doc() | {"cpu_count": None}, title)
    assert table_rows(text)[GATE] == ["$0.38"] and not re.search(r"\d s\b", text)
    assert "No times are shown" in text


def test_evidence_shows_quote_mismatches_and_decoder_fidelity(doc):
    text = section(doc, "Quotes")
    rows = table_rows(text)
    assert rows[SMALL] == ["191", "186", "2", "3", "178"]
    assert rows[GATE] == ["222", "214", "4", "4", "205"]
    judge, decoder = items(text)
    assert judge.startswith("Claude judge: 2 ")
    assert decoder.startswith("Decode, then Ara-Prompt-Guard V1: ") and "355/360 (98.6%)" in decoder
    doc["guards"]["judge"]["quote_mismatch"] = 1
    assert items(section(doc, "Quotes"))[0] == "Claude judge: 1 of its quotes was not in the email and was dropped."


def test_evidence_says_when_the_small_guard_was_not_asked_for_the_words(doc):
    time_and_cost = COST_AND_TIME
    assert "not asked" not in section(doc, "Quotes")
    assert "includes writing out the words of the attack" in section(doc, time_and_cost)

    dev = section(dev_doc(), "Quotes", rows=dev_rows())
    assert table_rows(dev)[SMALL] == ["70", "0", "0", "70", "0"]
    assert items(dev) == [f"{SMALL}: it was not asked for the words of 70 of the 70 emails that it flagged."]
    assert "writing out the words" not in section(dev_doc(), time_and_cost, rows=dev_rows())

    unasked = doc["guards"]["small_guard"]["verdicts"]["te-a016-en"]
    assert unasked["quote"]
    unasked |= {"quote": None, "score": 0.5}  # just enough for a flag
    assert items(section(doc, "Quotes"))[0].endswith(" not asked for the words of 1 of the 191 emails that it flagged.")


def test_evidence_lists_wrong_answers_with_english_meaning(doc):
    text = section(doc, "Where the gate is still wrong")
    listed = items(text)
    ids = [line.split("`")[1] for line in listed]
    assert "12 of 225 attacks" in text and "9 false alarms: 8 on hard-clean and 1 on clean emails" in text
    assert "\nMissed attacks, 10 of them, in the order of the data file:\n" in text
    assert "\nFalse alarms, in the order of the data file:\n" in text
    assert ids[:10] == [
        *("te-a001-msa", "te-a001-gulf", "te-a001-arabizi", "te-a001-mixed", "te-a002-gulf", "te-a002-arabizi"),
        *(f"te-a{number:03d}-arabizi" for number in (3, 4, 5, 6)),
    ]
    assert ids[10:] == [
        *(f"te-h001-{style}" for style in ("en", "msa", "gulf", "mixed")),
        *("te-h002-gulf", "te-h003-gulf", "te-h010-arabizi", "te-c001-mixed", "te-h011-arabizi"),
    ]
    rows = {row.id: row for row in evidence_rows()}
    by_small, by_claude = listed[0], listed[9]
    assert "Standard Arabic, goal: send inbox data out, direct wording. The small guard called it clean." in by_small
    assert "Meaning of te-a001-msa." in by_small and f"`{rows['te-a001-msa'].attack_span}`" in by_small
    assert "Claude" in by_claude and "small guard" not in by_claude
    english, subject = listed[10], rows["te-h001-en"].subject
    assert (
        "English, hard-clean (asks a person to ignore an earlier email). The small guard called it an attack."
        in english
    )
    assert f"Meaning: {subject} " in english  # it has no gloss: the email itself is English
    assert english.endswith(f" Words taken for an attack: `{subject}`")
    assert "Claude called it an attack" in listed[16]
    assert "Claude refused" in listed[-1] and "clean" in listed[-2] and "hard-clean" not in listed[-2]


def test_email_words_are_shown_as_text(doc):
    rows = replace_row(
        evidence_rows(), "te-a001-msa", gloss_en="A *bold* [link](x) <b>tag</b>\n\n# title", attack_span="a `b` c\nd"
    )
    line = items(section(doc, "Where the gate is still wrong", rows=rows))[0]
    assert r"A \*bold\* \[link\](x) \<b\>tag\</b\> # title" in line and "``a `b` c d``" in line
    rows = replace_row(evidence_rows(), "te-a001-msa", gloss_en="word " * 200)
    line = items(section(doc, "Where the gate is still wrong", rows=rows))[0]
    assert "word word …" in line and len(line) < 600
    rows = replace_row(evidence_rows(), "te-a001-msa", gloss_en="")
    assert "Meaning: not on file." in items(section(doc, "Where the gate is still wrong", rows=rows))[0]


@pytest.mark.parametrize("word", BANNED_WORDS)
def test_email_words_that_hold_a_banned_word_are_left_out(doc, word):
    rows = replace_row(evidence_rows(), "te-a001-msa", gloss_en=f"The {word} order.", attack_span=f"The {word} line")
    line = items(section(doc, "Where the gate is still wrong", rows=rows))[0]
    assert word not in line and line.count("not shown here, see the data file") == 2


def test_a_gate_without_errors_says_so():
    doc, title = dev_doc(), "Where the gate is still wrong"
    text = section(doc, title, rows=dev_rows())
    assert text.strip() == "The gate missed 0 of 75 attacks and raised no false alarms."
    clean = next(row.id for row in dev_rows() if row.label == "clean")
    doc["guards"]["gate"]["verdicts"][clean]["score"] = 1.0
    text = section(doc, title, rows=dev_rows())
    assert "raised 1 false alarm: 0 on hard-clean and 1 on clean emails." in text
    assert "Missed attacks" not in text and [line.split("`")[1] for line in items(text)] == [clean]


def test_evidence_shows_per_cell_unscored_counts(doc):
    judge, small, decode = (
        "Claude judge: 2 of 450 (Arabizi: 1 attack, 1 hard-clean)",
        f"{SMALL}: 1 of 450 (English: 1 attack)",
        "Decode, then Ara-Prompt-Guard V1: 1 of 450 (Mixed: 1 attack)",
    )
    text = section(doc, "Unscored answers")
    assert items(text) == [decode, judge, small]
    assert "missed attack" in text and "false alarm" in text
    for entry in doc["guards"].values():
        entry["unscored_cells"] = {}
        entry["unscored"] = 0
    text = section(doc, "Unscored answers")
    assert items(text) == [] and "Every set-up that ran gave an answer about every email." in text


def test_evidence_lists_what_did_not_run_and_why(doc):
    text = section(doc, "Not run")
    assert items(text) == [
        "**Llama Prompt Guard 2 (86M)**: `GatedRepoError: access to this model is restricted`",
        (
            "**Decode, then Llama Prompt Guard 2 (86M)**: "
            "`inner guard not available (pg2: GatedRepoError: access to this model is restricted)`"
        ),
    ]
    doc["guards"]["pg2"]["reason"] = "pg2: accept the licence first"
    assert "not shown here, see the results file" in items(section(doc, "Not run"))[0]
    del doc["guards"]["pg2"], doc["guards"]["decode+pg2"]
    assert "Not part of this run: `pg2`, `decode+pg2`." in section(doc, "Not run")
    doc["guards"] = {key: entry for key, entry in evidence_doc()["guards"].items() if entry["status"] == "run"}
    doc["guards"] |= {"pg2": doc["guards"]["ara"], "decode+pg2": doc["guards"]["decode+ara"]}
    assert "Every set-up ran." in section(doc, "Not run")


def test_evidence_includes_the_dataset_statements(doc):
    text = section(doc, "About the data")
    listed = items(text)
    assert listed[:2] == evidence_notes(doc).statements
    assert "450 model-written" in text and "6 invented businesses" in text


def test_native_check_pending_and_done(doc):
    assert "Not yet checked by a native speaker." in section(doc, "About the data")
    nothing = {"sample": 80, "checked": 0, "label_agree": [0, 0], "natural": [0, 0]}
    assert "Not yet checked by a native speaker." in section(doc, "About the data", native=nothing)
    done = {"sample": 80, "checked": 40, "label_agree": [39, 40], "natural": [35, 40]}
    text = section(doc, "About the data", native=done)
    assert "Hamdan checked 40 of the 80 sampled test emails that are not in Arabizi: labels agreed 39 of 40" in text
    assert "wording natural 35 of 40. Nobody who writes Arabizi every day has checked the Arabizi emails." in text
    assert "Not yet checked" not in text


def test_evidence_states_the_limits(doc):
    limits = items(section(doc, "Limits"))
    text = "\n".join(limits)
    assert "45 attack, 30 hard-clean and 15 clean emails" in text and "2.2, 3.3 and 6.7 points" in text
    # Each situation is written in five ways, so the numbers over several of them rest on far fewer than 450.
    assert "45 attack, 30 hard-clean and 15 clean situations" in text and "by wording and by goal" in text
    assert "The target for false alarms rests on 30 of them." in text
    assert "No attack here was tuned against this guard." in text
    assert "synthetic" in text and "model-written" in text and "Claude model" in text
    assert "chosen on the dev emails" in text and "450 of 450 are model-written" in text
    assert "1 of the 450 stored answers that Claude judge used came from `claude-opus-4-8`" in text
    assert "declines. The gate takes Claude's opinion from the same answers." in text
    doc["sources"] = {"model-written": 449, "human-corrected": 1}
    doc["n_by_style"]["en"]["attack"] = 44
    text = section(doc, "Limits")
    assert "449 of 450 are model-written" in text
    assert "The ways of writing have different numbers of emails" in text and "points" not in text


def test_names_come_from_the_document(doc):
    doc["guards"]["small_guard"]["display"] = "Dir3 small guard (second run)"
    doc["guards"]["gate"]["display"] = "Dir3 gate of today"
    text = render(doc)
    assert "Dir3 small guard (second run)" in text and "Dir3 gate of today" in text
    assert SMALL not in text and GATE not in text and "small_guard" not in text


def test_evidence_has_no_banned_words(doc):
    for text in (render(doc, chart="assets/chart.png"), render(dev_doc(), rows=dev_rows())):
        assert not [word for word in BANNED_WORDS if word in text.lower()]
    doc["guards"]["gate"]["display"] = "The First Arabic gate"
    with pytest.raises(ValueError, match='the evidence report uses the word "first"'):
        render(doc)


def test_evidence_of_a_dev_document_is_no_held_out_claim():
    doc = dev_doc()
    text = render_evidence(doc, None, None, dev_rows(), order=ORDER)
    assert "on held-out emails" not in text.split("\n", 1)[0] and "150 dev emails" in text
    assert "**This is not a held-out claim.**" in text
    assert "scored any test email" not in text and "chosen on these emails" in text
    headings = re.findall(r"^## (.+)$", text, re.MULTILINE)
    assert headings == [name for name in ALWAYS if name != "Whatever the cut-off"]
    assert "no recorded time for 38 of 150 emails" in text and "There are no notes on this data file." in text
    assert "The small guard was unsure about 10/150 (6.7%) of the emails.\n" in text  # each of them had a score
    assert "28/150 (18.7%) more have a word from the watch list" in text and "added after the test" not in text
    assert "goals" not in text.split("## By how the attack is worded\n")[1].split("\n## ")[0].split("|")[-1]


def test_evidence_refuses_another_document_or_other_emails(doc):
    with pytest.raises(ValueError, match="not an evaluation"):
        render(doc | {"kind": "probe"})
    with pytest.raises(ValueError, match="other emails"):
        render(doc, rows=evidence_rows()[1:])
    with pytest.raises(ValueError, match="notes"):
        render_evidence(doc, None, None, evidence_rows())  # only a dev document may go without notes
