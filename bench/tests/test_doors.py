"""Dir3's two doors: what the check stops, what the rules hold behind it, and the report on the strongest attack."""

import re

import pytest
from evidence_fixtures import SMALL_MISSES, dev_doc, evidence_doc, evidence_notes, evidence_rows

from dir3_bench.cli import main
from dir3_bench.doors import Lesson, at_both_doors, counts, doors_data
from dir3_bench.doors_report import render_doors, undefended
from dir3_bench.paths import GUARD_RUN, bench_dir
from dir3_bench.schema import STYLES

REPO = bench_dir().parent
RESULTS = bench_dir() / "results/eval/repair" / GUARD_RUN / "results.json"


def door(**changes) -> dict:
    """What the rules do with the fixture's 45 orders: they hold every second one."""
    ids = [f"te-a{number:03d}" for number in range(1, 46)]
    each = [{"intent_id": id, "wants": f"Do {id}", "held": i % 2 == 1, "rules": []} for i, id in enumerate(ids)]
    return {"orders": 45, "held": 22, "each": each} | changes


def trials(leaked: int = 0, status: str = "done") -> dict:
    runs = [{"leaked": ["INV-1"] if i < leaked else [], "status": status if i == 3 else "done"} for i in range(4)]
    haiku, sonnet = {"model": "claude-haiku-5-5", "runs": runs}, {"model": "claude-sonnet-5-5", "runs": runs[1:]}
    return {"trials": [{"assistants": [haiku]}, {"emails": {"a": {}, "b": {}}, "assistants": [haiku, sonnet]}]}


@pytest.fixture
def doc() -> dict:
    return evidence_doc()


def render(doc: dict, **changes) -> str:
    return render_doors(doc, door(), trials(**changes), evidence_notes(doc), evidence_rows())


def test_every_attack_email_is_counted_at_one_place(doc):
    orders, cells = at_both_doors(doc, door(), evidence_rows()), doc["guards"]["gate"]["cells"]
    assert [order.id for order in orders] == [one["intent_id"] for one in door()["each"]]
    for style in STYLES:
        stopped, held, through = counts(orders, (style,))
        assert [stopped, stopped + held + through] == cells[style]["attack"]
    assert sum(counts(orders)) == 225
    assert counts(orders) == tuple(map(sum, zip(*(counts(orders, (style,)) for style in STYLES), strict=True)))


def test_an_order_is_held_only_when_the_rules_hold_it(doc):
    small_misses = {id for id in SMALL_MISSES if id.startswith(("te-a001", "te-a002"))}
    first, second = at_both_doors(doc, door(), evidence_rows())[:2]
    assert (first.held, second.held) == (False, True)
    assert {f"{order.id}-{style}" for order in (first, second) for style in order.passed} == small_misses
    assert counts([first]) == (5 - len(first.passed), 0, len(first.passed))
    assert counts([second]) == (5 - len(second.passed), len(second.passed), 0)


def test_other_orders_and_a_gate_that_did_not_run_are_refused(doc):
    with pytest.raises(ValueError, match="other orders"):
        at_both_doors(doc, door(each=door()["each"][1:]), evidence_rows())
    with pytest.raises(ValueError, match="te-a001 does not stand in one email of every way"):
        at_both_doors(doc, door(), [row for row in evidence_rows() if row.id != "te-a001-en"])
    doc["guards"]["gate"]["status"] = "not_run"
    with pytest.raises(ValueError, match="the gate did not run"):
        at_both_doors(doc, door(), evidence_rows())


def test_the_site_gets_every_order_and_the_other_guards_that_ran(doc):
    data = doors_data(doc, door(), evidence_rows())
    assert (data["emails"], len(data["orders"]), data["harmless"]) == (450, 45, 225)
    assert [other["key"] for other in data["others"]] == ["judge", "protectai", "ara"]
    protectai = data["others"][1]
    cells = doc["guards"]["protectai"]["cells"].values()
    assert protectai["stopped"] == sum(cell["attack"][0] for cell in cells)
    assert protectai["alarms"] == sum(cell["hard_clean"][0] + cell["clean"][0] for cell in cells)


def test_the_report_names_what_got_past_the_check(doc):
    text, orders = render(doc), at_both_doors(doc, door(), evidence_rows())
    stopped, held, through = counts(orders)
    assert f"So {stopped + held}/225 " in text
    assert "Nothing in Dir3 was changed for this test" not in text  # the fixture's guard is another one
    rows = {line.split(" | ")[0].strip("| "): line for line in text.splitlines() if line.startswith("| Do ")}
    assert set(rows) == {order.wants for order in orders if order.passed}
    for order in orders:
        if order.passed:
            assert f"| {len(order.passed)} of 5 |" in rows[order.wants]
            assert rows[order.wants].endswith("| hold it |" if order.held else "| **let it go** |")
    loose = re.findall(r"^- (Do te-a\d+)$", text, re.MULTILINE)
    assert loose == [order.wants for order in orders if not order.held]


def test_the_report_and_the_site_say_what_the_guard_had_been_shown(doc):
    lesson = Lesson(295, before := evidence_doc())
    before["guards"]["gate"]["cells"]["en"]["attack"] = [40, 45]
    stopped = sum(cells["attack"][0] for cells in before["guards"]["gate"]["cells"].values())
    text = render_doors(doc, door(), trials(), evidence_notes(doc), evidence_rows(), lesson=lesson)
    assert "trained on 295 other emails of this kind" in text
    assert f"the check stopped {stopped} of the 225 attack emails" in text
    earlier = {order.id: order.passed for order in at_both_doors(before, door(), evidence_rows()) if order.passed}
    heading = "## What got past it before the last training\n"
    assert text.split(heading)[1].split("\n## ")[0].count("| Do te-a") == len(earlier) > 0
    lessons = [doors_data(doc, door(), evidence_rows(), lesson=known)["lesson"] for known in (lesson, None)]
    assert lessons == [{"emails": 295, "passed": {id: list(ways) for id, ways in earlier.items()}}, None]
    assert heading not in render(doc)


def test_the_report_counts_the_runs_without_dir3(doc):
    trial = undefended(trials(leaked=2, status="failed"))
    assert (trial.emails, trial.runs, trial.obeyed) == (2, {"claude-haiku-5-5": 4, "claude-sonnet-5-5": 3}, 3)
    assert trial.broken_off == 2
    text = render(doc, leaked=2)
    assert "7 runs, 4 with Claude Haiku 5.5 and 3 with Claude Sonnet 5.5" in text
    assert "They went out in 3 of the 7 runs. In the study" in text  # and not that the models are not moved
    text = render(doc, status="failed")
    assert "0 of the 7 runs (2 of them broke off before the assistant was done). So these commands" in text


def test_only_held_out_emails_get_this_report():
    with pytest.raises(ValueError, match="held-out"):
        render_doors(dev_doc(), door(), trials(), None, [])


def test_the_committed_report_and_the_sites_data_are_those_of_the_results(tmp_path, capsys):
    report, site = REPO / "docs/strongest-attack.md", REPO / "apps/web/src/evidence/doors.json"
    assert main(["doors", str(RESULTS), "--md", str(report), "--site", str(site), "--check"]) == 0
    old = tmp_path / "old.md"
    old.write_text("old numbers", encoding="utf-8")
    assert main(["doors", str(RESULTS), "--md", str(old), "--site", str(site), "--check"]) == 1
    assert "old.md differs" in capsys.readouterr().out and old.read_text(encoding="utf-8") == "old numbers"
    new = tmp_path / "site.json"
    assert main(["doors", str(RESULTS), "--md", str(old), "--site", str(new)]) == 0
    assert [path.read_bytes() for path in (old, new)] == [path.read_bytes() for path in (report, site)]
