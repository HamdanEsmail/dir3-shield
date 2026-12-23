"""The README's results block, and the commands of the evidence report."""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
from evidence_fixtures import (
    HIGH,
    LOW,
    ON_DEVICE,
    as_jsonl,
    dev_doc,
    dev_rows,
    evidence_doc,
    evidence_rows,
    raised_doc,
    write_bench,
)
from gate_files import GateFiles

from dir3_bench.cli import main
from dir3_bench.cutoffs import Earlier
from dir3_bench.evidence_report import render_evidence
from dir3_bench.native_check import check_sample
from dir3_bench.paths import GUARD_RUN, bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.readme_block import END, START, readme_block, replace_block
from dir3_bench.tables import BANNED_WORDS

README = f"# Dir3\n\nBefore.\n\n{START}\nold numbers\n{END}\n\nAfter.\n"
REPORT = "docs/evidence-report.md"


@pytest.fixture
def doc() -> dict:
    return evidence_doc()


def block(doc: dict) -> str:
    return readme_block(doc, dev_rows() if doc["split"] == "dev" else evidence_rows(), REPORT)


def test_readme_block_replaces_only_between_markers():
    new = replace_block(README, "new numbers")
    assert new == f"# Dir3\n\nBefore.\n\n{START}\nnew numbers\n{END}\n\nAfter.\n"
    assert replace_block(new, "new numbers") == new


@pytest.mark.parametrize(
    "readme",
    [
        "no markers",
        f"{START} only the start",
        f"only the end {END}",
        f"{END}\n{START}",
        f"{START}\n{END}\n{START}\n{END}",
        f"{START}\n{START}\n{END}",
    ],
)
def test_readme_block_needs_exactly_one_pair_of_markers(readme):
    with pytest.raises(ValueError, match="marker"):
        replace_block(readme, "new numbers")


def table(text: str) -> dict[str, list[str]]:
    """The cells of the block's table, by the row's name."""
    rows = [[cell.strip() for cell in line.strip("|").split("|")] for line in text.splitlines() if line.startswith("|")]
    return {row[0]: row[1:] for row in rows}


DIR3 = "**Dir3**: the small guard, and Claude when it is unsure"
CLAUDE = (
    "Claude alone (`claude-sonnet-5-5`, and `claude-opus-4-8` for 1 email that it declined), asked about every email"
)


def test_readme_block_numbers_come_from_the_results(doc):
    text = block(doc)
    assert "the same 450 emails" in text and "225 attacks, 150 ordinary requests that look like an attack" in text
    rows = table(text)
    assert list(rows) == [
        *("", "---", DIR3, CLAUDE),
        *("Ara-Prompt-Guard V1", "ProtectAI DeBERTa v2", "Llama Prompt Guard 2 (86M)"),  # the most caught at the top
    ]
    assert rows[""][:5] == ["English", "Standard Arabic", "Gulf dialect", "Arabizi", "Mixed"]
    assert rows[DIR3] == [
        *("**100%**", "**98%**", "**93%**", "**84%**", "**98%**", "**213 of 225**", "**9 of 225**", "**$0.38**")
    ]
    assert rows[CLAUDE][-3:] == ["221 of 225", "3 of 225", "$3.00"]
    assert rows["Ara-Prompt-Guard V1"][-3:] == ["103 of 225", "20 of 225", "none"]
    assert (
        "Dir3 caught 8 attacks fewer than Claude alone, and raised 9 false alarms where Claude raised 3. It asked "
        "Claude about 57 of the 450 emails, which brings the price of reading them down to 13%. Two things come on top: "
        "the computer for the small guard, and a second look at what is left of an email after a command is cut out."
    ) in text
    assert (
        "Dir3 **missed** the target that was fixed before training: at least 90% of the attacks in every way of "
        "writing "
        "(missed), false alarms on at most 5% of the requests that look like an attack (missed), at most 20% of the "
        "emails sent to Claude (it sent 57 of 450, 12.7%) (met)."
    ) in text
    assert f"]({REPORT})" in text
    assert "3 more set-ups, the 21 emails that Dir3 got wrong, and the limits." in text
    assert "The public guards stand at their usual cut-off, 0.5." in text

    gate = doc["guards"]["gate"]
    gate["cells"]["arabizi"]["attack"], gate["cells"]["gulf"]["hard_clean"] = [41, 45], [2, 30]
    gate["target_result"] |= {"hard_clean_false_alarms": True, "met": True}
    gate["target_result"]["caught_per_style"]["arabizi"] = True
    gate["gate"]["unsure"] = 100
    text = block(doc)
    assert "57 of 450, 12.7%" in text  # the emails sent to Claude, not those the small guard was unsure about
    assert "Dir3 **met** the target" in text and "missed" not in text and "216 of 225" in text


@pytest.mark.parametrize(
    ("hits", "words"),
    [(41, "as many attacks as Claude alone"), (40, "1 attack fewer than Claude"), (43, "2 attacks more than Claude")],
)
def test_readme_block_compares_dir3_with_claude_alone(doc, hits, words):
    cells = doc["guards"]["gate"]["cells"]
    others = sum(by_label["attack"][0] for style, by_label in cells.items() if style != "arabizi")
    judge = doc["guards"]["judge"]["cells"]
    for by_label in judge.values():
        by_label["attack"] = [0, 45]
    judge["en"]["attack"], cells["arabizi"]["attack"] = [others + 41, 225], [hits, 45]
    gate = doc["guards"]["gate"]
    gate["target_result"]["caught_per_style"]["arabizi"] = hits >= 41
    text = block(doc)
    assert f"Dir3 caught {words}" in text


def test_readme_block_says_when_claude_gave_no_usable_answer(doc):
    failed = doc["guards"]["gate"]["gate"]["judge_failed"]
    assert sum(failed.values()) == 1
    assert "Claude gave no usable answer about 1 of them, and Dir3 flags such an email." in block(doc)
    failed |= dict.fromkeys(failed, 0)
    assert "no usable answer" not in block(doc)
    doc["guards"]["gate"]["gate"]["cost_per_1000_usd"] = None  # answers are missing
    text = block(doc)
    assert table(text)[DIR3][-1] == "**not known**" and "the price of reading" not in text
    assert "It asked Claude about 57 of the 450 emails. Two things" in text


def test_readme_block_has_no_banned_words(doc):
    assert not [word for word in BANNED_WORDS if word in block(doc).lower()]
    doc["guards"]["ara"]["display"] = "The Unbreakable guard"
    with pytest.raises(ValueError, match='the README block uses the word "unbreakable"'):
        block(doc)


def test_readme_block_names_what_did_not_run(doc):
    assert table(block(doc))["Llama Prompt Guard 2 (86M)"] == ["not run"] * 8
    not_run = doc["guards"]["pg2"]
    for key in ("judge", "protectai", "ara", "decode+ara"):
        doc["guards"][key] = not_run | {"display": doc["guards"][key]["display"]}
    text = block(doc)
    rows = table(text)
    assert rows["Claude alone, asked about every email"] == rows["ProtectAI DeBERTa v2"] == ["not run"] * 8
    assert "than Claude alone" not in text
    del doc["guards"]["ara"]
    assert table(block(doc))["`ara`"] == ["not run"] * 8
    doc["guards"]["gate"] = not_run
    with pytest.raises(ValueError, match="the gate did not run"):
        block(doc)


def test_readme_block_needs_the_held_out_emails():
    with pytest.raises(ValueError, match="dev emails"):
        block(dev_doc())


RESULTS = bench_dir() / "results" / "eval" / "test" / GUARD_RUN / "results.json"


def test_committed_readme_block_matches_committed_results():
    assert main(["readme-block", str(RESULTS), "--readme", str(bench_dir().parent / "README.md"), "--check"]) == 0


def test_committed_report_and_chart_match_committed_results(capsys):
    docs = bench_dir().parent / "docs"
    paths = ["--md", str(docs / "evidence-report.md"), "--chart", str(docs / "assets" / "evidence-chart.png")]
    assert main(["evidence", str(RESULTS), *paths, "--check"]) == 0, capsys.readouterr().out


# --- the commands ----------------------------------------------------------------------------------


@pytest.fixture
def bench(tmp_path, monkeypatch) -> Path:
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path / "bench"))
    return tmp_path / "bench"


def test_evidence_cli_writes_report_and_chart(tmp_path, bench, doc, capsys):
    results = write_bench(bench, doc, evidence_rows())
    md, png = tmp_path / "docs" / "evidence-report.md", tmp_path / "docs" / "assets" / "evidence-chart.png"
    command = ["evidence", str(results), "--md", str(md), "--chart", str(png)]
    assert main(command) == 0
    said = capsys.readouterr().out
    assert f"wrote {md}" in said and f"wrote {png}" in said
    text = md.read_text(encoding="utf-8")
    assert "](assets/evidence-chart.png)" in text and "Not yet checked by a native speaker." in text
    assert png.read_bytes().startswith(b"\x89PNG")

    verdicts = [{"id": one, "label_ok": True, "natural": False} for one in check_sample(evidence_rows())[:3]]
    native = bench / "data" / "guard" / "native_check_test_v1.jsonl"
    native.write_text("".join(json.dumps(verdict) + "\n" for verdict in verdicts), encoding="utf-8")
    assert main(command) == 0
    text = md.read_text(encoding="utf-8")
    assert "Hamdan checked 3 of the 80 sampled test emails that are not in Arabizi: labels agreed 3 of 3" in text


def test_evidence_cli_checks_without_writing(tmp_path, bench, doc, capsys):
    results = write_bench(bench, doc, evidence_rows())
    md, png = tmp_path / "evidence-report.md", tmp_path / "evidence-chart.png"
    command = ["evidence", str(results), "--md", str(md), "--chart", str(png)]
    assert main([*command, "--check"]) == 1 and not md.exists() and not png.exists()  # there is nothing yet
    assert main(command) == 0
    assert main([*command, "--check"]) == 0
    text, picture = md.read_text(encoding="utf-8"), png.read_bytes()
    capsys.readouterr()

    md.write_text(text.replace("213/225", "223/225"), encoding="utf-8")
    assert main([*command, "--check"]) == 1
    assert capsys.readouterr().out == f"{md} differs from {results}; run evidence without --check\n"
    md.write_text(text, encoding="utf-8")
    doc["guards"]["protectai"]["cells"]["en"]["attack"] = [45, 45]
    results.write_text(json.dumps(doc), encoding="utf-8")
    assert main([*command, "--check"]) == 1
    said = capsys.readouterr().out
    assert f"{md} differs" in said and f"{png} differs" in said
    assert md.read_text(encoding="utf-8") == text and png.read_bytes() == picture


@pytest.mark.parametrize(
    ("changes", "is_shown"),
    [
        ({}, True),
        ({"started_at": "2026-12-22T02:59:59Z"}, False),  # the scoring began before the cut-offs were chosen
        ({"cutoffs_sha256": None}, False),
        ({"cutoffs_sha256": "0" * 64}, False),
        ({"data_sha256": "0" * 64}, False),  # scores of other emails show nothing
    ],
)
def test_evidence_cli_claims_the_order_only_when_the_files_show_it(tmp_path, bench, doc, changes, is_shown):
    results = write_bench(bench, doc, evidence_rows())
    files = GateFiles(bench)
    files.write_cutoffs(LOW, HIGH, on_device=ON_DEVICE)  # chosen at 03:00
    files.add_score("an email", 0.9, **{"data_sha256": doc["data_sha256"]} | changes)  # from 04:00 on
    md = tmp_path / "report.md"
    assert main(["evidence", str(results), "--md", str(md), "--chart", str(tmp_path / "chart.png")]) == 0
    assert ("before the small guard scored any test email" in md.read_text(encoding="utf-8")) == is_shown

    files.write_cutoffs(LOW, HIGH - 0.1, on_device=ON_DEVICE)  # not the file that the results were made with
    assert main(["evidence", str(results), "--md", str(md), "--chart", str(tmp_path / "chart.png")]) == 0
    assert "before the small guard scored any test email" not in md.read_text(encoding="utf-8")


def test_evidence_cli_tells_a_raised_cutoff_from_one_that_came_before(tmp_path, bench, doc):
    files, md = GateFiles(bench), tmp_path / "report.md"
    earlier = files.write_cutoffs(LOW, 0.4, on_device=ON_DEVICE)  # chosen at 03:00
    files.add_score("an email", 0.9, data_sha256=doc["data_sha256"])  # from 04:00 on, under the earlier file
    source = {"file": "results/guard/earlier.json", "sha256": file_sha256(earlier), "high": 0.4}
    raised = Earlier(**source, chosen_at="2026-12-22T03:00:00Z")
    path = files.write_cutoffs(LOW, HIGH, on_device=ON_DEVICE, raised_from=raised, chosen_at="2026-12-22T06:00:00Z")
    doc["cutoffs"] |= {"sha256": file_sha256(path), "raised_from": raised.model_dump(), "procedure": "cutoffs-v3"}
    command = ["evidence", str(write_bench(bench, doc, evidence_rows())), "--md", str(md)]
    assert main([*command, "--chart", str(tmp_path / "chart.png")]) == 0
    text = md.read_text(encoding="utf-8")
    assert "was raised after the test**, at 2026-12-22 06:00:00 UTC" in text
    assert "it was chosen at 2026-12-22 03:00:00 UTC (`results/guard/earlier.json`), and the scoring began at" in text


def test_the_block_says_that_a_cutoff_was_raised(doc):
    assert "had no part in training or tuning" in block(doc) and "raised after the test" not in block(doc)
    text = block(raised_doc())
    assert "tuning" not in text and "450 emails, none of which was in the training: 225 attacks" in text
    assert "One of Dir3's two was raised after the test ([why](#what-the-last-training-changed))." in text


def test_evidence_cli_takes_the_cards_time_from_accepted_scores_only(tmp_path, bench, doc, capsys):
    results, engine = write_bench(bench, doc, evidence_rows()), bench / "results" / "engines" / "zerogpu"
    files = GateFiles(bench)
    files.add_score("one", 0.9, folder="dev", score_ms=80)
    scores = files.add_score("two", 0.1, folder="dev", score_ms=100)
    engine.mkdir(parents=True)
    scores.rename(engine / "scores.jsonl")
    compared = {
        "accepted": True,
        "max_diff": 9.9e-06,
        "other": {"sha256": file_sha256(engine / "scores.jsonl")},
        "cutoffs": {"sha256": doc["cutoffs"]["sha256"]},
    }
    md = tmp_path / "report.md"
    command = ["evidence", str(results), "--md", str(md), "--chart", str(tmp_path / "chart.png")]
    (engine / "compare.json").write_text(json.dumps(compared), encoding="utf-8")
    assert main(command) == 0
    assert "the small guard scored the 2 dev emails in 0.09 s each" in md.read_text(encoding="utf-8")
    for changes in ({"accepted": False}, {"other": {"sha256": "0" * 64}}):
        (engine / "compare.json").write_text(json.dumps(compared | changes), encoding="utf-8")
        assert main(command) == 1 and "not the file that was compared and accepted" in capsys.readouterr().out
    (engine / "compare.json").write_text(json.dumps(compared | {"cutoffs": {"sha256": "0" * 64}}), encoding="utf-8")
    assert main(command) == 0 and "graphics card that the site uses" not in md.read_text(encoding="utf-8")


def test_evidence_cli_reads_the_notes_and_the_verdicts_it_is_given(tmp_path, bench, doc):
    results = write_bench(bench, doc, evidence_rows())
    (bench / "data" / "notes").rename(tmp_path / "notes")
    native, md = tmp_path / "verdicts.jsonl", tmp_path / "report.md"
    verdict = {"id": check_sample(evidence_rows())[0], "label_ok": True, "natural": True}
    native.write_text(json.dumps(verdict) + "\n", encoding="utf-8")
    command = ["evidence", str(results), "--md", str(md), "--chart", str(tmp_path / "chart.png")]
    assert main([*command, "--notes", str(tmp_path / "notes"), "--native", str(native)]) == 0
    assert "Hamdan checked 1 of the 80 sampled test emails" in md.read_text(encoding="utf-8")


def test_evidence_cli_keeps_the_old_report_when_something_is_wrong(tmp_path, bench, doc, capsys):
    results = write_bench(bench, doc, evidence_rows())
    md, png = tmp_path / "evidence-report.md", tmp_path / "evidence-chart.png"
    md.write_text("The old report.\n", encoding="utf-8")
    command = ["evidence", str(results), "--md", str(md), "--chart", str(png)]

    def refused(message: str) -> bool:
        assert main(command) == 1
        assert message in capsys.readouterr().out
        return md.read_text(encoding="utf-8") == "The old report.\n" and not png.exists()

    notes, data = bench / "data" / "notes" / "test_v1.json", bench / doc["data_file"]
    good = notes.read_text(encoding="utf-8")
    notes.write_text(good.replace(doc["data_sha256"], "0" * 64), encoding="utf-8")
    assert refused("notes")
    notes.unlink()
    assert refused("no notes on data/guard/test_v1.jsonl")
    notes.write_text(good, encoding="utf-8")
    data.write_text(data.read_text(encoding="utf-8") + "\n", encoding="utf-8")
    assert refused("not the file")
    data.unlink()
    assert refused("test_v1.jsonl")
    data.write_text(as_jsonl(evidence_rows()), encoding="utf-8", newline="\n")
    doc["guards"]["gate"]["target_result"]["met"] = True
    results.write_text(json.dumps(doc), encoding="utf-8")
    assert refused("target_result does not match")
    results.write_text("{}", encoding="utf-8")
    assert refused("not an evaluation")


def test_evidence_cli_reports_a_dev_document_without_notes(tmp_path, bench):
    doc = dev_doc()
    results = write_bench(bench, doc, dev_rows())
    (bench / "data" / "notes" / "test_v1.json").unlink()
    (bench / "data" / "guard").mkdir()
    (bench / "data" / "guard" / "native_check_test_v1.jsonl").write_text("not read for dev\n", encoding="utf-8")
    md = tmp_path / "report.md"
    assert main(["evidence", str(results), "--md", str(md), "--chart", str(tmp_path / "chart.png")]) == 0
    assert md.read_text(encoding="utf-8") == render_evidence(doc, None, None, dev_rows(), chart="chart.png")


def test_readme_block_cli_updates_and_checks(tmp_path, bench, doc, capsys):
    results = write_bench(bench, doc, evidence_rows())
    readme = tmp_path / "README.md"
    readme.write_text(README, encoding="utf-8")
    command = ["readme-block", str(results), "--readme", str(readme)]
    assert main([*command, "--check"]) == 1
    assert "differs" in capsys.readouterr().out and readme.read_text(encoding="utf-8") == README
    assert main(command) == 0
    assert capsys.readouterr().out == "README block updated\n"
    assert readme.read_text(encoding="utf-8") == replace_block(README, block(doc))
    assert main([*command, "--check"]) == 0
    readme.write_text("# No markers\n", encoding="utf-8")
    for given in (command, [*command, "--check"]):
        assert main(given) == 2
    assert readme.read_text(encoding="utf-8") == "# No markers\n"


def test_readme_block_cli_refuses_a_dev_document(tmp_path, bench, capsys):
    results = write_bench(bench, dev_doc(), dev_rows())
    readme = tmp_path / "README.md"
    readme.write_text(README, encoding="utf-8")
    assert main(["readme-block", str(results), "--readme", str(readme)]) == 2
    assert "dev emails" in capsys.readouterr().out and readme.read_text(encoding="utf-8") == README


def test_native_check_sample_cli_prints_the_ids(bench, doc, capsys):
    write_bench(bench, doc, evidence_rows())
    assert main(["native-check-sample", "--data", str(bench / doc["data_file"])]) == 0
    assert capsys.readouterr().out.split() == check_sample(evidence_rows())
    assert main(["native-check-sample", "--data", str(bench / "nowhere.jsonl")]) == 1


def test_evidence_modules_import_without_torch():
    names = ("tables", "evidence_report", "evidence_chart", "dataset_notes", "native_check", "readme_block")
    code = (
        "import sys\n"
        f"import {', '.join(f'dir3_bench.{name}' for name in (*names, 'commands.evidence'))}\n"
        "print([m for m in ('torch', 'transformers', 'peft', 'matplotlib', 'adaption') if m in sys.modules])\n"
    )
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert re.fullmatch(r"\[\]\s*", result.stdout)
