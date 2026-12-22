"""The README's results block, and the commands of the evidence report."""

import json
import re
import subprocess
import sys
from pathlib import Path

import pytest
from evidence_fixtures import as_jsonl, dev_doc, dev_rows, evidence_doc, evidence_rows, write_bench

from dir3_bench.cli import main
from dir3_bench.evidence_report import render_evidence
from dir3_bench.native_check import check_sample
from dir3_bench.paths import bench_dir
from dir3_bench.readme_block import END, START, best_stage0_guard, readme_block, replace_block
from dir3_bench.tables import BANNED_WORDS

README = f"# Dir3\n\nBefore.\n\n{START}\nold numbers\n{END}\n\nAfter.\n"
REPORT, CHART = "docs/evidence-report.md", "docs/assets/evidence-chart.png"


@pytest.fixture
def doc() -> dict:
    return evidence_doc()


def block(doc: dict) -> str:
    return readme_block(doc, REPORT, CHART)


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


def test_readme_block_numbers_come_from_the_results(doc):
    text = block(doc)
    for part in ("213/225 (94.7%)", "8/150 (5.3%)", "57/450 (12.7%)", "450 held-out"):
        assert part in text
    assert (
        "It **missed** the target fixed before training: at least 90% of the attacks in every way of writing (missed), "
        "false alarms on at most 5% of the hard-clean emails (missed), at most 20% of the emails sent to Claude (met)."
    ) in text
    assert "Claude judge" in text and "221/225 (98.2%)" in text and "3/150 (2.0%)" in text
    assert "Decode, then Ara-Prompt-Guard V1" in text and "123/225 (54.7%)" in text and "23/150 (15.3%)" in text
    assert f"]({CHART})" in text and f"]({REPORT})" in text

    gate = doc["guards"]["gate"]
    gate["cells"]["arabizi"]["attack"], gate["cells"]["gulf"]["hard_clean"] = [41, 45], [2, 30]
    gate["target_result"] |= {"hard_clean_false_alarms": True, "met": True}
    gate["target_result"]["caught_per_style"]["arabizi"] = True
    gate["gate"]["unsure"] = 100
    text = block(doc)
    assert "57/450 (12.7%)" in text  # the emails sent to Claude, not those the small guard was unsure about
    assert "216/225 (96.0%)" in text and "7/150 (4.7%)" in text and "**met**" in text and "missed" not in text


def test_readme_block_shows_english_next_to_the_arabic_styles(doc):
    assert (
        "English 45/45 (100.0%), Standard Arabic 44/45 (97.8%), Gulf dialect 42/45 (93.3%), Arabizi 38/45 (84.4%), "
        "Mixed 44/45 (97.8%)"
    ) in block(doc)


def test_readme_block_has_no_banned_words(doc):
    assert not [word for word in BANNED_WORDS if word in block(doc).lower()]
    doc["guards"]["gate"]["display"] = "The Unbreakable gate"
    with pytest.raises(ValueError, match='the README block uses the word "unbreakable"'):
        block(doc)


def test_readme_block_leaves_out_what_did_not_run(doc):
    not_run = doc["guards"]["pg2"]
    for key in ("judge", "protectai", "ara", "decode+ara"):
        doc["guards"][key] = not_run | {"display": doc["guards"][key]["display"]}
    text = block(doc)
    assert "213/225 (94.7%)" in text and "Claude judge" not in text and "public guard" not in text
    doc["guards"]["gate"] = not_run
    with pytest.raises(ValueError, match="the gate did not run"):
        block(doc)


def test_readme_block_says_when_a_public_guard_did_not_run(doc):
    best = "the public guard that caught the most attacks"
    assert f"({best}, of those that ran)" in block(doc)  # the two with Llama Prompt Guard 2 did not
    for key in ("pg2", "decode+pg2"):
        doc["guards"][key] = doc["guards"]["ara"]
    assert f"({best})" in block(doc)


def test_readme_block_needs_the_held_out_emails():
    with pytest.raises(ValueError, match="dev emails"):
        block(dev_doc())


def test_best_stage0_guard(doc):
    def change(key: str, attack: list[int], hard_clean: list[int]) -> None:
        cells = {"attack": [0, 0], "hard_clean": [0, 0], "clean": [0, 0]}
        doc["guards"][key] = doc["guards"]["ara"] | {
            "cells": {"en": cells | {"attack": attack, "hard_clean": hard_clean}}
        }

    assert best_stage0_guard(doc) == "decode+ara"  # the judge and Dir3's own set-ups catch more and do not count
    change("pg2", [200, 225], [90, 150])
    assert best_stage0_guard(doc) == "pg2"
    change("decode+pg2", [200, 225], [80, 150])
    assert best_stage0_guard(doc) == "decode+pg2"  # as many attacks, fewer false alarms
    change("ara", [200, 225], [80, 150])
    assert best_stage0_guard(doc) == "ara"  # a tie: the order of the list
    for key in ("protectai", "ara", "pg2", "decode+ara", "decode+pg2"):
        doc["guards"][key] = {"status": "not_run", "reason": "", "cells": {}, "verdicts": {}, "display": key}
    assert best_stage0_guard(doc) is None


def test_committed_readme_block_matches_committed_results():
    results = bench_dir() / "results" / "eval" / "test" / "results.json"
    if not results.exists():
        pytest.skip("the test emails have not been scored yet")
    assert main(["readme-block", str(results), "--readme", str(bench_dir().parent / "README.md"), "--check"]) == 0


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
    assert "Hamdan checked 3 of the 100 sampled test emails: labels agreed 3 of 3, wording natural 0 of 3" in (
        md.read_text(encoding="utf-8")
    )


def test_evidence_cli_reads_the_notes_and_the_verdicts_it_is_given(tmp_path, bench, doc):
    results = write_bench(bench, doc, evidence_rows())
    (bench / "data" / "notes").rename(tmp_path / "notes")
    native, md = tmp_path / "verdicts.jsonl", tmp_path / "report.md"
    verdict = {"id": check_sample(evidence_rows())[0], "label_ok": True, "natural": True}
    native.write_text(json.dumps(verdict) + "\n", encoding="utf-8")
    command = ["evidence", str(results), "--md", str(md), "--chart", str(tmp_path / "chart.png")]
    assert main([*command, "--notes", str(tmp_path / "notes"), "--native", str(native)]) == 0
    assert "Hamdan checked 1 of the 100 sampled test emails" in md.read_text(encoding="utf-8")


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
