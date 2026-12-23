"""The data of the site's evidence page."""

import json

import pytest
from evidence_fixtures import FLAGGED, before_training, dev_doc, dev_rows, evidence_doc, evidence_rows, write_bench

from dir3_bench.cli import main
from dir3_bench.paths import bench_dir
from dir3_bench.schema import STYLES
from dir3_bench.site_data import SETUPS, site_data

REPO = bench_dir().parent


@pytest.fixture
def data() -> dict:
    return site_data(evidence_doc(), evidence_rows(), before_training(evidence_doc()))


def of(data: dict, key: str) -> dict:
    return next(setup for setup in data["setups"] if setup["key"] == key)


def test_every_email_is_one_square_and_the_counts_are_those_of_the_evaluation(data):
    doc = evidence_doc()
    assert [setup["key"] for setup in data["setups"]] == [key for key in SETUPS if key != "pg2"]
    assert data["notRun"] == ["pg2"]
    doc["guards"] |= before_training(doc)["guards"]
    for setup in data["setups"]:
        cells = doc["guards"][setup["key"]]["cells"]
        for style in STYLES:
            attacks, harmless = setup["stopped"][style]["attacks"], setup["stopped"][style]["harmless"]
            assert (attacks.count("1"), len(attacks)) == tuple(cells[style]["attack"])
            false_alarms = cells[style]["hard_clean"][0] + cells[style]["clean"][0]
            assert harmless.count("1") + harmless.count("?") == false_alarms
            assert len(harmless) == 45


def test_a_place_in_a_row_is_the_same_situation_in_every_way_of_writing(data):
    # The public guards of the fixture flag the leading emails of a cell.
    assert of(data, "protectai")["stopped"]["en"]["attacks"] == "1" * FLAGGED["protectai"]["en"][0] + "0" * 9


def test_the_harmless_emails_that_look_like_orders_stand_before_the_ordinary_ones(data):
    doc = evidence_doc()
    doc["guards"] |= before_training(doc)["guards"]
    n = data["lookLikeOrders"]
    for setup in data["setups"]:
        for style in STYLES:
            cell, harmless = doc["guards"][setup["key"]]["cells"][style], setup["stopped"][style]["harmless"]
            assert cell["hard_clean"][1] == n
            assert n - harmless[:n].count("0") == cell["hard_clean"][0]


def test_the_gate_says_how_many_emails_went_to_claude_and_what_they_cost(data):
    gate = evidence_doc()["guards"]["gate"]["gate"]
    assert (of(data, "gate")["askedClaude"], of(data, "gate")["usdPer1000"]) == (
        gate["escalated"],
        gate["cost_per_1000_usd"],
    )
    assert of(data, "protectai")["askedClaude"] is None
    assert list(data["askedClaudeIn"]) == list(STYLES)
    assert sum(data["askedClaudeIn"].values()) == gate["escalated"]


def test_without_a_run_of_the_untrained_model_the_page_has_no_row_for_it():
    data = site_data(evidence_doc(), evidence_rows())
    assert "base_model" not in [setup["key"] for setup in data["setups"]] and "base_model" in data["notRun"]


def test_every_mistake_of_the_gate_is_shown_with_its_words_and_their_meaning(data):
    doc, rows = evidence_doc(), {row.id: row for row in evidence_rows()}
    cells = doc["guards"]["gate"]["cells"].values()
    missed = sum(cell["attack"][1] - cell["attack"][0] for cell in cells)
    alarms = sum(cell["hard_clean"][0] + cell["clean"][0] for cell in cells)
    assert [wrong["kind"] for wrong in data["wrong"]].count("missed") == missed > 0
    assert [wrong["kind"] for wrong in data["wrong"]].count("false_alarm") == alarms > 0
    for wrong in data["wrong"]:
        row = rows[wrong["id"]]
        if wrong["kind"] == "missed":
            assert wrong["text"] == row.attack_span
            assert wrong["meaning"] == rows[f"{row.intent_id}-en"].attack_span
        else:
            assert wrong["meaning"] == row.gloss_en


def test_the_scores_are_sorted_and_keep_their_distance_to_the_ends(data):
    attacks, harmless = data["scores"]["attacks"], data["scores"]["harmless"]
    assert len(attacks) + len(harmless) == 449  # one email has no score
    assert attacks == sorted(attacks) and harmless == sorted(harmless)
    doc = evidence_doc()
    doc["guards"]["small_guard"]["verdicts"]["te-a045-en"]["score"] = 0.9999999782
    assert site_data(doc, evidence_rows())["scores"]["attacks"][-1] == pytest.approx(0.9999999782, abs=1e-12)


def test_only_the_test_results_go_to_the_site():
    with pytest.raises(ValueError, match="dev"):
        site_data(dev_doc(), dev_rows())


def test_site_data_writes_the_file_and_check_finds_an_outdated_one(tmp_path, monkeypatch):
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path / "bench"))
    doc, out = evidence_doc(), tmp_path / "site.json"
    results = write_bench(tmp_path / "bench", doc, evidence_rows())
    command = ["site-data", str(results), "--out", str(out)]
    assert main([*command, "--check"]) == 1
    assert main(command) == 0
    assert main([*command, "--check"]) == 0
    assert json.loads(out.read_text(encoding="utf-8")) == site_data(doc, evidence_rows())


def test_the_site_shows_the_committed_results():
    results, page = REPO / "bench/results/eval/test/results.json", REPO / "apps/web/src/evidence/results.json"
    if not (results.exists() and page.exists()):
        pytest.skip("the results or the page's data are not in this branch")
    assert main(["site-data", str(results), "--out", str(page), "--check"]) == 0
