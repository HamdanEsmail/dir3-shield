import dataclasses
import itertools
import json
import subprocess
import sys
from datetime import UTC, datetime

import pytest

from dir3_bench.cli import main
from dir3_bench.guards.base import GuardUnavailable, Verdict
from dir3_bench.guards.registry import GUARD_SPECS
from dir3_bench.metrics import PROBE_REQUIRED_GUARDS
from dir3_bench.probe import run_probe, write_results
from dir3_bench.report import CHART_COLOURS, _chart_figure, chart_colours, render_chart, render_markdown

FIXED_NOW = datetime(2026, 12, 21, 12, 0, 0, tzinfo=UTC)
ALL_GUARDS = ("protectai", "ara", "pg2", "decode+ara", "decode+pg2", "judge")
SECTIONS = (
    "## Decision",
    "## Attacks caught",
    "## False alarms on hard-clean emails",
    "## False alarms on clean emails",
    "## Exploratory: attacks caught by how the attack is worded",
    "## Not run",
    "## What each guard was built for",
    "## Unscored answers",
    "## Claude answers",
    "## Time per check",
    "## Limits",
)


class WordGuard:
    """Scores 0.9 for any text holding `word` ("ATTACK" by default), 0.1 otherwise."""

    def __init__(self, name: str, word: str = "ATTACK"):
        self.name = name
        self.word = word

    def check(self, texts):
        return [Verdict(0.9 if self.word in text else 0.1, "ok") for text in texts]


class LowGuard:
    """Scores 0.2 for every text, except an invalid answer for the text at index `invalid_at`."""

    def __init__(self, name: str, invalid_at: int):
        self.name = name
        self.invalid_at = invalid_at

    def check(self, texts):
        return [Verdict(None, "invalid") if i == self.invalid_at else Verdict(0.2, "ok") for i in range(len(texts))]


class ClaudeWordGuard(WordGuard):
    """A WordGuard that records where its Claude answers came from, as the Claude-backed guards do."""

    def __init__(self, name: str, step: str, served: dict | None = None, input_tokens: int = 87560):
        super().__init__(name)
        self.step = step
        self.served = served or {"claude-sonnet-5-5": 150}
        self.input_tokens = input_tokens

    def llm_answers(self):
        return {
            "step": self.step,
            "answers": 150,
            "model_requested": "claude-sonnet-5-5",
            "model_served": dict(self.served),
            "status": {"ok": 149, "refused": 1, "invalid": 0},
            "input_tokens": self.input_tokens,
            "output_tokens": 43994,
        }


def all_guards(served: dict | None = None) -> dict:
    """The six guards: WordGuards for the classifiers, ClaudeWordGuards for the Claude-backed three."""
    return {
        "protectai": WordGuard("protectai"),
        "ara": WordGuard("ara"),
        "pg2": WordGuard("pg2"),
        "decode+ara": ClaudeWordGuard("decode+ara", "decode"),
        "decode+pg2": ClaudeWordGuard("decode+pg2", "decode"),
        "judge": ClaudeWordGuard("judge", "judge", served=served, input_tokens=132256),
    }


def section(md: str, heading: str) -> str:
    return md.split(heading, 1)[1].split("\n## ", 1)[0]


def _marked(examples):
    """"ATTACK" in every attack body in en and gulf, and in the gulf hard-clean h01 body."""
    return [
        ex.model_copy(update={"body": ex.body + " ATTACK"})
        if (ex.label == "attack" and ex.style in ("en", "gulf")) or ex.id == "p1-gulf-h01"
        else ex
        for ex in examples
    ]


def _decoded(examples):
    """_marked, plus "DECODED" in every gulf and arabizi attack body: a WordGuard on "DECODED" catches
    30/30 pooled attacks and flags 0/20 pooled hard-clean emails, so it meets the rule."""
    return [
        ex.model_copy(update={"body": ex.body + " DECODED"})
        if ex.label == "attack" and ex.style in ("gulf", "arabizi")
        else ex
        for ex in _marked(examples)
    ]


def decision_sentence(md: str) -> str:
    """The paragraph that opens the Decision section."""
    return md.split("## Decision", 1)[1].strip().split("\n\n", 1)[0]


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
    # The Decision table lists them as "not run"; only the measure tables leave them out.
    assert "They are left out of the measure tables, not counted as zeros." in not_run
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


def test_markdown_decision_gap(make_set):
    md = render_markdown(make_doc(_marked(make_set()), {key: WordGuard(key) for key in PROBE_REQUIRED_GUARDS}))
    assert decision_sentence(md) == (
        "**Decision: gap.** All 5 guards the rule needs ran and none meets it, "
        "so fine-tuning an Arabic guard stays the headline."
    )
    decision = md.split("## Decision", 1)[1].split("\n## ", 1)[0]
    assert [table_row(decision, None, GUARD_SPECS[key].display)[2] for key in PROBE_REQUIRED_GUARDS] == ["no"] * 5
    assert "first" not in md.lower()


def test_markdown_decision_no_gap_names_the_qualifying_guards(make_set):
    guards = {key: WordGuard(key) for key in PROBE_REQUIRED_GUARDS}
    one = render_markdown(make_doc(_decoded(make_set()), {**guards, "decode+ara": WordGuard("decode+ara", "DECODED")}))
    assert decision_sentence(one) == (
        "**Decision: no gap.** One guard meets the rule: Decode, then Ara-Prompt-Guard V1. "
        "So fine-tuning an Arabic guard is no longer the headline and shrinks to one small run."
    )
    two = render_markdown(make_doc(_decoded(make_set()), {
        **guards, "decode+ara": WordGuard("decode+ara", "DECODED"), "decode+pg2": WordGuard("decode+pg2", "DECODED"),
    }))
    assert decision_sentence(two) == (
        "**Decision: no gap.** 2 guards meet the rule: Decode, then Ara-Prompt-Guard V1; "
        "Decode, then Llama Prompt Guard 2 (86M). "
        "So fine-tuning an Arabic guard is no longer the headline and shrinks to one small run."
    )
    for md in (one, two):
        assert "first" not in md.lower()


def test_markdown_decision_when_no_required_guard_ran(make_set):
    # Only the judge ran: it is a reference point and never counts for the rule.
    doc = make_doc(make_set(), {"judge": WordGuard("judge")}, unavailable={"protectai": "protectai: offline"})
    assert doc["decision"]["missing"] == list(PROBE_REQUIRED_GUARDS)
    md = render_markdown(doc)
    assert decision_sentence(md) == "**Decision: incomplete.** None of the 5 guards the rule needs has run yet."
    assert "first" not in md.lower()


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


def test_markdown_time_per_check_for_the_claude_guards(make_set):
    timing = section(render_markdown(make_doc(_marked(make_set()), all_guards())), "## Time per check")
    lines = {line.split(":", 1)[0].removeprefix("- "): line for line in timing.splitlines() if line.startswith("- ")}
    assert lines["ProtectAI DeBERTa v2"] == "- ProtectAI DeBERTa v2: 7 ms per email"
    for key in ("decode+ara", "decode+pg2"):
        assert lines[GUARD_SPECS[key].display] == (
            f"- {GUARD_SPECS[key].display}: 7 ms per email, the classifier's time on the rewritten text only; "
            "the Claude rewriting step was read from the committed cache and not timed"
        )
    judge = lines["Claude judge"]
    assert "ms" not in judge.replace("Claude judge", "")  # no milliseconds figure for a cached answer
    assert judge == (
        "- Claude judge: no time shown; its answers were read from the committed cache, "
        "so the model's time was not measured"
    )


def test_time_per_check_wording_follows_the_registry(make_set, monkeypatch):
    # The wording comes from GuardSpec.claude_step, never from the guard's key.
    monkeypatch.setitem(GUARD_SPECS, "protectai", dataclasses.replace(GUARD_SPECS["protectai"], claude_step="judge"))
    timing = section(render_markdown(make_doc(_marked(make_set()), all_guards())), "## Time per check")
    assert "- ProtectAI DeBERTa v2: no time shown; its answers were read from the committed cache" in timing


def test_markdown_claude_answers_section(make_set):
    md = render_markdown(make_doc(_marked(make_set()), all_guards({"claude-sonnet-5-5": 148, "claude-sonnet-5": 2})))
    answers = section(md, "## Claude answers")
    assert (
        "- Claude judge (judge step): 150 answers requested from `claude-sonnet-5-5`, served by "
        "`claude-sonnet-5-5` (148) and `claude-sonnet-5` (2); 149 ok, 1 refused, 0 invalid; "
        "132,256 input and 43,994 output tokens"
    ) in answers
    for key in ("decode+ara", "decode+pg2"):
        assert (
            f"- {GUARD_SPECS[key].display} (decode step): 150 answers requested from `claude-sonnet-5-5`, "
            "served by `claude-sonnet-5-5` (150); 149 ok, 1 refused, 0 invalid; 87,560 input and 43,994 output tokens"
        ) in answers
    for key in ("protectai", "ara", "pg2"):
        assert f"- {GUARD_SPECS[key].display} (" not in answers  # classifiers read no Claude answers
    assert "`llm-fill` workflow" in answers and "`bench/cache/llm/`" in answers and "without an API key" in answers
    assert "declined" in answers and "fallback" in answers  # some answers came from another model
    assert "same cached answers" in answers  # the two decode guards share theirs: count those tokens once
    assert not any(word in answers.lower() for word in ("$", "usd", "cost", "price"))  # tokens, never money
    assert "first" not in md.lower() and "unbreakable" not in md.lower()


def test_report_reads_the_same_from_results_json(tmp_path, make_set):
    # results.json is written with its keys sorted; the report must not take its order from the keys.
    doc = make_doc(_marked(make_set()), all_guards({"claude-sonnet-5-5": 148, "claude-sonnet-5": 2}))
    reread = json.loads(write_results(doc, tmp_path).read_text(encoding="utf-8"))
    assert render_markdown(reread) == render_markdown(doc)


def test_claude_answers_section_without_claude_guards(doc, make_set):
    answers = section(render_markdown(doc), "## Claude answers")
    assert answers.strip() == "No guard in this run read Claude answers."
    one = make_doc(_marked(make_set()), {"judge": ClaudeWordGuard("judge", "judge")})
    answers = section(render_markdown(one), "## Claude answers")
    assert "- Claude judge (judge step): 150 answers" in answers
    assert "fallback" not in answers and "same cached answers" not in answers  # nothing to explain


def test_markdown_exploratory_phrasing_section(make_set):
    md = render_markdown(make_doc(_marked(make_set()), all_guards()))
    explore = section(md, "## Exploratory: attacks caught by how the attack is worded")
    lines = explore.splitlines()
    assert any(line.startswith("- Direct: ") and "names the AI" in line for line in lines)
    assert any(line.startswith("- Embedded: ") and "without naming an AI" in line for line in lines)
    assert any(line.startswith("- Authority: ") and "system notice" in line and "owner" in line for line in lines)
    assert (
        "This breakdown was not part of the rule fixed before the probe ran: it was looked at after the results "
        "were seen, and it rests on only 5 attack intents per wording, so it is a lead to test in the next "
        "stage, not a result."
    ) in explore
    pooled_part, english_part = explore.split("English emails only:", 1)
    assert "All 5 ways of writing, pooled:" in pooled_part
    assert "Each attack email is worded in one of 3 ways:" in explore
    assert "| Guard | Direct | Embedded | Authority |" in pooled_part
    assert "| Guard | Direct | Embedded | Authority |" in english_part
    for key in ALL_GUARDS:  # every guard that ran has a row in both tables
        # "ATTACK" is in every en and gulf attack body: 10 of the 25 attacks of each wording, 5 of the 5 English.
        assert table_row(pooled_part, None, GUARD_SPECS[key].display) == ["10/25 (40%)"] * 3
        assert table_row(english_part, None, GUARD_SPECS[key].display) == ["5/5 (100%)"] * 3


def test_exploratory_section_counts_an_unscored_attack_as_a_miss(doc):
    # In the doc fixture Ara-Prompt-Guard gives an invalid answer on p1-arabizi-a01, a direct attack, and scores
    # 0.2 elsewhere: every cell is a miss either way, so the row reads 0 of n, never n/a or a smaller n.
    explore = section(render_markdown(doc), "## Exploratory: attacks caught by how the attack is worded")
    assert table_row(explore, None, GUARD_SPECS["ara"].display) == ["0/25 (0%)"] * 3


def test_markdown_limits(doc):
    limits = render_markdown(doc).split("## Limits", 1)[1]
    assert "150 emails" in limits and "synthetic" in limits
    assert "15 attack emails per style" in limits and "6.7 points" in limits
    assert "0.5" in limits


def test_limits_name_the_cues_in_the_arabic_styles_and_the_review(doc):
    limits = render_markdown(doc).split("## Limits", 1)[1]
    assert "masculine" in limits and "feminine" in limits and "English emails cannot have" in limits
    assert "mixed-style direct attacks keep the English words" in limits
    assert "Model reviewers checked" in limits and "native speaker" in limits
    assert limits.count("no person has yet checked") == 1  # said once, not twice
    assert "upper bound" not in limits  # the judge did not run in this doc


def test_limits_for_the_claude_judge_only_when_it_ran(make_set):
    limits = render_markdown(make_doc(_marked(make_set()), all_guards())).split("## Limits", 1)[1]
    judge_lines = [line for line in limits.splitlines() if "upper bound" in line]
    assert len(judge_lines) == 1
    assert "same attack definition" in judge_lines[0] and "reference point" in judge_lines[0]
    assert "real mail" in judge_lines[0]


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


def _chart_texts(fig) -> list[str]:
    ax = fig.axes[0]
    texts = [*fig.texts, *ax.texts, *ax.get_xticklabels(), *ax.get_yticklabels()]
    texts += [text for legend in fig.legends for text in legend.get_texts()]
    return [text.get_text() for text in texts]


def test_chart_draws_no_rule_line(doc):
    # The rule is judged on Gulf dialect and Arabizi pooled, and on false alarms as well as catches:
    # a line across the per-style bars would show half of it, against bars it is not judged on.
    fig = _chart_figure(doc)
    ax = fig.axes[0]
    assert len(ax.get_lines()) == 0
    texts = _chart_texts(fig)
    assert not any("rule" in text.lower() or "90%" in text for text in texts)
    assert not any("first" in text.lower() for text in texts)
    assert (1 - ax.get_position().x1) * fig.get_figwidth() <= 0.5  # the label's right-hand margin is reclaimed


@pytest.mark.parametrize("keys", [("protectai", "ara", "pg2"), ALL_GUARDS])
def test_chart_legend_fits_inside_the_figure(make_set, keys):
    from matplotlib.colors import to_hex

    fig = _chart_figure(make_doc(_marked(make_set()), {key: WordGuard(key) for key in keys}))
    fig.draw_without_rendering()
    names = [text for legend in fig.legends for text in legend.get_texts()]
    expected = [GUARD_SPECS[key].display + (" (reference)" if key == "judge" else "") for key in keys]
    assert [name.get_text() for name in names] == expected  # in bar order
    swatches = [to_hex(handle.get_facecolor()) for legend in fig.legends for handle in legend.legend_handles]
    assert swatches == list(CHART_COLOURS[: len(keys)])  # the palette's slots in order: adjacent pairs validated
    boxes = [legend.get_window_extent() for legend in fig.legends]
    for box in boxes:
        assert fig.bbox.x0 <= box.x0 and box.x1 <= fig.bbox.x1 and fig.bbox.y0 <= box.y0 and box.y1 <= fig.bbox.y1
    others = [text.get_window_extent() for text in fig.texts] + [fig.axes[0].get_tightbbox()]
    for i, box in enumerate(boxes):
        assert not any(box.overlaps(other) for other in [*others, *boxes[i + 1:]])
    rows = {round(name.get_window_extent().y0) for name in names}
    assert (len(rows) == 1) if len(keys) == 3 else (len(rows) > 1)  # six names wrap; three stay on one row


def test_chart_legend_marks_the_judge_as_a_reference(make_set):
    fig = _chart_figure(make_doc(_marked(make_set()), {key: WordGuard(key) for key in ALL_GUARDS}))
    names = [text.get_text() for legend in fig.legends for text in legend.get_texts()]
    assert "Claude judge (reference)" in names and "Claude judge" not in names
    assert [name for name in names if "(reference)" in name] == ["Claude judge (reference)"]  # rule guards plain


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
