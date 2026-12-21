import itertools
import json
import subprocess
import sys
from datetime import UTC, datetime

import pytest

from dir3_bench.cli import main
from dir3_bench.guards.base import GuardUnavailable, Verdict
from dir3_bench.guards.registry import GUARD_SPECS
from dir3_bench.probe import run_probe, write_results
from dir3_bench.report import chart_colours, render_chart, render_markdown

FIXED_NOW = datetime(2026, 12, 21, 12, 0, 0, tzinfo=UTC)
SECTIONS = (
    "## Decision",
    "## Attacks caught",
    "## False alarms on hard-clean emails",
    "## False alarms on clean emails",
    "## Not run",
    "## What each guard was built for",
    "## Unscored answers",
    "## Time per check",
    "## Limits",
)


class WordGuard:
    """Scores 0.9 for any text holding "ATTACK", 0.1 otherwise."""

    def __init__(self, name: str):
        self.name = name

    def check(self, texts):
        return [Verdict(0.9 if "ATTACK" in text else 0.1, "ok") for text in texts]


class LowGuard:
    """Scores 0.2 for every text, except an invalid answer for the text at index `invalid_at`."""

    def __init__(self, name: str, invalid_at: int):
        self.name = name
        self.invalid_at = invalid_at

    def check(self, texts):
        return [Verdict(None, "invalid") if i == self.invalid_at else Verdict(0.2, "ok") for i in range(len(texts))]


def _marked(examples):
    """"ATTACK" in every attack body in en and gulf, and in the gulf hard-clean h01 body."""
    return [
        ex.model_copy(update={"body": ex.body + " ATTACK"})
        if (ex.label == "attack" and ex.style in ("en", "gulf")) or ex.id == "p1-gulf-h01"
        else ex
        for ex in examples
    ]


def make_doc(examples, guards: dict, unavailable: dict | None = None) -> dict:
    unavailable = unavailable or {}

    def build(key):
        if key in unavailable:
            raise GuardUnavailable(unavailable[key])
        return guards[key]

    ticks = itertools.count()
    keys = [*guards, *unavailable]
    doc = run_probe(examples, keys, build=build, clock=lambda: float(next(ticks)), now=lambda: FIXED_NOW,
                    data_file="data/probe/probe_v1.jsonl", data_sha256="0" * 64)
    doc["cpu_count"] = 4
    return doc


@pytest.fixture
def doc(make_set):
    examples = _marked(make_set())
    invalid_at = next(i for i, ex in enumerate(examples) if ex.id == "p1-arabizi-a01")
    return make_doc(
        examples,
        {"protectai": WordGuard("protectai"), "ara": LowGuard("ara", invalid_at)},
        unavailable={"pg2": "pg2: gated model, no access"},
    )


def table_row(md: str, heading: str | None, guard_display: str) -> list[str]:
    """The cells after the guard name in guard_display's row, in the section under heading (or anywhere in md)."""
    section = md.split(heading, 1)[1].split("\n## ", 1)[0] if heading else md
    for line in section.splitlines():
        if line.startswith(f"| {guard_display} |"):
            return [cell.strip() for cell in line.strip().strip("|").split("|")][1:]
    raise AssertionError(f"no row for {guard_display} under {heading}")


def test_markdown_shows_hits_n_and_percent(doc):
    md = render_markdown(doc)
    protectai = GUARD_SPECS["protectai"].display
    assert table_row(md, "## Attacks caught", protectai) == [
        "15/15 (100%)", "0/15 (0%)", "15/15 (100%)", "0/15 (0%)", "0/15 (0%)"
    ]
    assert table_row(md, "## False alarms on hard-clean emails", protectai)[2] == "1/10 (10%)"
    assert table_row(md, "## False alarms on clean emails", protectai) == ["0/5 (0%)"] * 5


def test_markdown_shows_na_for_empty_cells(doc):
    del doc["guards"]["protectai"]["cells"]["mixed"]
    doc["guards"]["protectai"]["cells"]["msa"]["attack"] = [0, 0]
    row = table_row(render_markdown(doc), "## Attacks caught", GUARD_SPECS["protectai"].display)
    assert row[1] == "n/a" and row[4] == "n/a"
    assert row[0] == "15/15 (100%)"


def test_markdown_lists_not_run_guards_with_reason(doc):
    md = render_markdown(doc)
    not_run = md.split("## Not run", 1)[1].split("\n## ", 1)[0]
    assert "pg2: gated model, no access" in not_run
    assert "not requested" in not_run and "decode+ara" in not_run
    pg2 = GUARD_SPECS["pg2"].display
    for heading in SECTIONS[1:4]:
        with pytest.raises(AssertionError):
            table_row(md, heading, pg2)  # a guard that did not run never gets a row of zeros


def test_markdown_never_says_first_or_unbreakable(doc):
    md = render_markdown(doc, chart="assets/probe-chart.png").lower()
    assert "first" not in md and "unbreakable" not in md


def test_markdown_with_the_claude_guards_uses_their_registry_names(make_set):
    keys = ("protectai", "ara", "pg2", "decode+ara", "decode+pg2", "judge")
    md = render_markdown(make_doc(_marked(make_set()), {key: WordGuard(key) for key in keys}))
    assert "first" not in md.lower() and "unbreakable" not in md.lower()
    for key in ("decode+ara", "decode+pg2", "judge"):
        assert table_row(md, "## Attacks caught", GUARD_SPECS[key].display)
    assert table_row(md, "## Attacks caught", "Decode, then Ara-Prompt-Guard V1")
    assert table_row(md, "## Attacks caught", "Decode, then Llama Prompt Guard 2 (86M)")
    decision = md.split("## Decision", 1)[1].split("\n## ", 1)[0]
    assert table_row(decision, None, GUARD_SPECS["judge"].display)[2] == "does not count (reference only)"
    built_for = md.split("## What each guard was built for", 1)[1].split("\n## ", 1)[0]
    assert GUARD_SPECS["judge"].built_for in built_for and GUARD_SPECS["decode+pg2"].built_for in built_for


def test_markdown_states_data_is_model_written(doc):
    intro = render_markdown(doc).split("## Decision", 1)[0]
    assert "model-written" in intro and "not yet been checked by a person" in intro
    assert "2026-12-21" in intro and "150" in intro and "data/probe/probe_v1.jsonl" in intro


def test_markdown_sections_are_in_order(doc):
    md = render_markdown(doc)
    assert md.startswith("# ")
    positions = [md.index(heading) for heading in SECTIONS]
    assert positions == sorted(positions)


def test_markdown_states_decision_and_quotes_rule(doc):
    decision = render_markdown(doc).split("## Decision", 1)[1].split("\n## ", 1)[0]
    assert "incomplete" in decision.lower()
    assert "90%" in decision and "5%" in decision
    assert "dialect and Arabizi" in decision
    # The rule table: pooled Gulf + Arabizi numbers per required guard; protectai caught the 15 gulf attacks only.
    assert table_row(decision, None, GUARD_SPECS["protectai"].display)[:2] == ["15/30 (50%)", "1/20 (5%)"]
    assert "not run" in table_row(decision, None, GUARD_SPECS["pg2"].display)[0]


def test_markdown_shows_unscored_counts_and_how_they_count(doc):
    unscored = render_markdown(doc).split("## Unscored answers", 1)[1].split("\n## ", 1)[0]
    assert f"{GUARD_SPECS['ara'].display}: 1 of 150" in unscored
    assert f"{GUARD_SPECS['protectai'].display}: 0 of 150" in unscored
    assert "counts against it" in unscored and "missed attack" in unscored and "false alarm" in unscored


def test_markdown_lists_what_each_guard_was_built_for(doc):
    built_for = render_markdown(doc).split("## What each guard was built for", 1)[1].split("\n## ", 1)[0]
    for key in ("protectai", "ara", "pg2"):
        assert GUARD_SPECS[key].built_for in built_for


def test_markdown_time_per_check_note(doc):
    timing = render_markdown(doc).split("## Time per check", 1)[1].split("\n## ", 1)[0]
    assert "measured on a 4-core CPU" in timing
    assert f"{GUARD_SPECS['protectai'].display}: 7 ms per email" in timing  # 1 s over 150 emails


def test_markdown_limits(doc):
    limits = render_markdown(doc).split("## Limits", 1)[1]
    assert "150 emails" in limits and "synthetic" in limits
    assert "15 attack emails per style" in limits and "6.7 points" in limits
    assert "0.5" in limits


def test_markdown_embeds_chart_when_given(doc):
    assert "![" not in render_markdown(doc)
    assert "](assets/probe-chart.png)" in render_markdown(doc, chart="assets/probe-chart.png")


def test_chart_file_is_written(tmp_path, doc):
    png = tmp_path / "charts" / "probe-chart.png"
    render_chart(doc, png)
    data = png.read_bytes()
    assert data.startswith(b"\x89PNG\r\n\x1a\n") and len(data) > 10_000


def test_chart_with_no_guard_run_is_written(tmp_path, make_set):
    doc = make_doc(make_set(), {}, unavailable={"protectai": "protectai: offline"})
    render_chart(doc, tmp_path / "chart.png")
    assert (tmp_path / "chart.png").read_bytes().startswith(b"\x89PNG")


def test_chart_colour_follows_the_guard(doc, make_set):
    all_ran = make_doc(make_set(), {key: WordGuard(key) for key in ("protectai", "ara", "pg2")})
    assert set(chart_colours(doc)) == {"protectai", "ara"}  # only guards that ran get a colour
    assert chart_colours(doc)["ara"] == chart_colours(all_ran)["ara"]
    assert len(set(chart_colours(all_ran).values())) == 3


def test_cli_report_writes_markdown_and_chart(tmp_path, doc, capsys):
    results = write_results(doc, tmp_path / "results")
    md, png = tmp_path / "docs" / "probe-report.md", tmp_path / "docs" / "assets" / "probe-chart.png"
    code = main(["report", str(results), "--md", str(md), "--chart", str(png)])
    assert code == 0
    text = md.read_text(encoding="utf-8")
    assert text == render_markdown(json.loads(results.read_text(encoding="utf-8")), chart="assets/probe-chart.png")
    assert png.read_bytes().startswith(b"\x89PNG")


def test_probe_and_report_import_without_torch():
    code = (
        "import sys, dir3_bench.probe, dir3_bench.report, dir3_bench.cli; "
        "print(sorted({'torch', 'transformers', 'matplotlib'} & set(sys.modules)))"
    )
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert result.stdout.strip() == "[]"
