"""The small-multiples chart: what it shows, and that every part of the picture can be read."""

import pytest
from evidence_fixtures import dev_doc, evidence_doc, raised_doc

from dir3_bench import evidence_chart
from dir3_bench.evidence_chart import (
    INK,
    INK_SECONDARY,
    PANEL_ORDER,
    SERIES,
    SHORT_STYLE,
    _chart_figure,
    chart_spec,
    chart_texts,
    drawn_from,
    render_evidence_chart,
)
from dir3_bench.schema import STYLES
from dir3_bench.tables import BANNED_WORDS

PX = 200 / 96  # a CSS pixel in the pixels of a 200 dpi figure


@pytest.fixture
def doc() -> dict:
    return evidence_doc()


def panel(doc: dict, key: str):
    return next(panel for panel in chart_spec(doc).panels if panel.key == key)


def labels(doc: dict, key: str) -> dict[tuple[str, str], str | None]:
    return {(bar.style, bar.series): bar.label for bar in panel(doc, key).bars}


def visible_texts(fig) -> list:
    from matplotlib.text import Text

    return [text for text in fig.findobj(Text) if text.get_visible() and text.get_text().strip()]


def columns(fig) -> list:
    """The column marks of every panel."""
    from matplotlib.patches import PathPatch

    return [patch for ax in fig.axes for patch in ax.patches if isinstance(patch, PathPatch)]


def test_chart_spec_has_one_panel_per_setup_in_order(doc):
    doc["guards"]["gate"]["display"] = "The gate of today"
    panels = chart_spec(doc).panels
    assert tuple(one.key for one in panels) == PANEL_ORDER
    assert [one.title for one in panels] == [doc["guards"][key]["display"] for key in PANEL_ORDER]
    for one in panels:
        if one.status == "run":
            assert [(bar.style, bar.series) for bar in one.bars] == [
                (style, series) for style in STYLES for series, _, _ in SERIES
            ]
    gate = {(bar.style, bar.series): bar.value for bar in panel(doc, "gate").bars}
    assert gate["arabizi", "attack"] == 38 / 45 and gate["gulf", "hard_clean"] == 3 / 30


def test_chart_uses_only_the_two_series_colours_for_marks(doc):
    from matplotlib.colors import to_hex

    colour_of = {series: colour for series, _, colour in SERIES}
    spec = chart_spec(doc)
    assert all(bar.colour == colour_of[bar.series] for one in spec.panels for bar in one.bars)
    assert spec.legend == tuple((name, colour) for _, name, colour in SERIES)
    fig = _chart_figure(spec)
    drawn = [bar for one in spec.panels for bar in one.bars if bar.value]
    assert sorted(to_hex(mark.get_facecolor()) for mark in columns(fig)) == sorted(bar.colour for bar in drawn)


def test_chart_text_never_uses_a_series_colour(doc):
    from matplotlib.colors import to_hex

    texts = visible_texts(_chart_figure(chart_spec(doc)))
    assert {to_hex(text.get_color()) for text in texts} == {INK, INK_SECONDARY}


def test_chart_labels_zero_and_na(doc):
    doc["guards"]["protectai"]["cells"]["mixed"]["attack"] = [0, 0]
    found = labels(doc, "protectai")
    assert found["gulf", "attack"] == "0%" and found["mixed", "attack"] == "n/a"
    assert found["en", "attack"] is None  # only the gate's panel labels its values
    fig = _chart_figure(chart_spec(doc))
    texts = [text.get_text() for text in fig.axes[0].texts]
    assert texts.count("0%") == 2 and texts.count("n/a") == 1  # Gulf dialect: no attack and no false alarm


def test_only_the_gate_labels_its_values(doc):
    assert list(labels(doc, "gate").values()) == ["100%", "3%", "98%", "3%", "93%", "10%", "84%", "7%", "98%", "3%"]
    for key in ("protectai", "ara", "decode+ara", "judge", "small_guard"):
        assert set(labels(doc, key).values()) <= {None, "0%"}


def test_not_run_setup_gets_a_not_run_panel(doc):
    del doc["guards"]["decode+pg2"]
    for key, title in (("pg2", "Llama Prompt Guard 2 (86M)"), ("decode+pg2", "decode+pg2")):
        one = panel(doc, key)
        assert (one.status, one.title, one.bars, one.note) == ("not_run", title, (), "not run")
    fig = _chart_figure(chart_spec(doc))
    [text] = [text for text in fig.axes[2].texts if text.get_text() == "not run"]
    assert text.get_position() == (0.5, 0.5) and (text.get_ha(), text.get_va()) == ("center", "center")
    assert text.get_transform() == fig.axes[2].transAxes


def test_chart_texts_have_no_banned_words(doc):
    for spec in (chart_spec(doc), chart_spec(dev_doc())):
        texts = chart_texts(spec)
        assert not [text for text in texts for word in BANNED_WORDS if word in text.lower()]
        assert {spec.title, spec.subtitle, spec.footer, *(name for name, _ in spec.legend)} <= set(texts)
        assert {one.title for one in spec.panels} | {"not run", "0%", *SHORT_STYLE.values()} <= set(texts)


def test_chart_says_what_it_shows(doc):
    spec = chart_spec(doc)
    assert spec.title == "Attacks caught and false alarms, by way of writing"
    assert spec.subtitle == (
        "Held-out test set, 450 emails. Each panel is one set-up. Attacks caught: higher is better. False alarms on "
        "hard-clean emails: lower is better. EN English, MSA Standard Arabic. Hard-clean: ordinary requests that look "
        "like an attack."
    )
    for part in ("data/guard/test_v1.jsonl", "synthetic, model-written", "cut-offs chosen on dev"):
        assert part in spec.footer
    assert "2026-12-23" in spec.footer and "before testing" not in spec.footer  # nobody has shown it
    assert "; cut-offs fixed on dev before testing; " in chart_spec(doc, cutoffs_first=True).footer
    raised = "; cut-offs chosen on dev, the upper one raised after testing; "
    assert raised in chart_spec(raised_doc(), cutoffs_first=True).footer
    doc["sources"], doc["cutoffs"] = {"model-written": 449, "human-corrected": 1}, None
    footer = chart_spec(doc).footer
    assert "synthetic" in footer and "model-written" not in footer and "cut-offs" not in footer


def test_a_dev_chart_makes_no_held_out_claim():
    spec = chart_spec(dev_doc())
    assert "Held-out" not in spec.subtitle and "not a held-out result" in spec.subtitle
    assert "before testing" not in spec.footer and "cut-offs chosen on these emails" in spec.footer


def test_columns_are_thin_with_a_small_gap_and_a_square_base(doc):
    fig = _chart_figure(chart_spec(doc))
    gate = fig.axes[PANEL_ORDER.index("gate")]
    boxes = [mark.get_path().get_extents(mark.get_transform()) for mark in columns(fig) if mark.axes is gate]
    assert len(boxes) == 10
    assert all(box.width <= 24 * PX + 0.01 for box in boxes)
    pairs = list(zip(boxes[::2], boxes[1::2], strict=True))
    assert all(right.x0 - left.x1 == pytest.approx(2 * PX, abs=0.01) for left, right in pairs)
    zero = gate.transData.transform((0, 0))[1]
    assert all(box.y0 == pytest.approx(zero) for box in boxes)
    attack_en = gate.transData.transform((0, 100))[1]
    assert boxes[0].y1 == pytest.approx(attack_en)  # 45 of 45


def test_ticks_are_on_the_left_column_only(doc):
    fig = _chart_figure(chart_spec(doc))
    ticks = [[text.get_text() for text in ax.get_yticklabels() if text.get_text()] for ax in fig.axes]
    assert ticks == [["0%", "50%", "100%"], [], [], []] * 2
    assert all([text.get_text() for text in ax.get_xticklabels()] == list(SHORT_STYLE.values()) for ax in fig.axes)
    assert all(ax.get_ylim() == (0, 100) for ax in fig.axes)


def crowded(doc: dict) -> dict:
    """Every set-up ran, and the gate's two columns are nearly as high as each other in every way of writing."""
    guards = doc["guards"]
    for key in ("pg2", "decode+pg2"):
        guards[key] = guards["ara"] | {"display": guards[key]["display"]}
    heights = {"en": (45, 25), "msa": (22, 15), "gulf": (22, 14), "arabizi": (1, 1), "mixed": (0, 0)}
    for style, (attack, hard) in heights.items():
        guards["gate"]["cells"][style] = {"attack": [attack, 45], "hard_clean": [hard, 30], "clean": [0, 15]}
    return doc


@pytest.mark.parametrize("font", ["Inter", "DejaVu Sans"])  # the second comes with matplotlib and is wider
@pytest.mark.parametrize("make", [evidence_doc, dev_doc, lambda: crowded(evidence_doc())])
def test_no_text_is_cut_off_or_drawn_over_another(make, font, monkeypatch):
    from matplotlib import rc_context

    fonts = {"font.family": "sans-serif", "font.sans-serif": [font, "DejaVu Sans"]}
    monkeypatch.setattr(evidence_chart, "_CHART_RC", fonts)
    with rc_context(fonts):
        fig = _chart_figure(chart_spec(make()))
        fig.draw_without_rendering()  # places the legend
        texts = visible_texts(fig)
        boxes = [text.get_window_extent() for text in texts]
    for text, box in zip(texts, boxes, strict=True):
        inside = fig.bbox.x0 < box.x0 and box.x1 < fig.bbox.x1 and fig.bbox.y0 < box.y0 and box.y1 < fig.bbox.y1
        assert inside, f"{text.get_text()!r} leaves the picture"
    for i, box in enumerate(boxes):
        over = [texts[i + 1 + j].get_text() for j, other in enumerate(boxes[i + 1 :]) if box.overlaps(other)]
        assert not over, f"{texts[i].get_text()!r} is drawn over {over}"
    marks = [mark.get_path().get_extents(mark.get_transform()) for mark in columns(fig)]
    for text, box in zip(texts, boxes, strict=True):
        assert not any(box.overlaps(mark) for mark in marks), f"{text.get_text()!r} is drawn over a column"


def test_chart_png_is_written(tmp_path, doc):
    png, spec = tmp_path / "assets" / "evidence-chart.png", chart_spec(doc)
    render_evidence_chart(spec, png)
    data = png.read_bytes()
    assert data.startswith(b"\x89PNG\r\n\x1a\n")
    assert (int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")) == (2400, 1320)
    render_evidence_chart(spec, png)
    assert png.read_bytes() == data


def test_the_picture_says_what_it_was_drawn_from(tmp_path, doc):
    png, spec = tmp_path / "evidence-chart.png", chart_spec(doc)
    render_evidence_chart(spec, png)
    assert drawn_from(png, spec)
    doc["guards"]["gate"]["cells"]["en"]["attack"] = [44, 45]
    assert not drawn_from(png, chart_spec(doc))
    png.write_bytes(b"\x89PNG of someone else")
    assert not drawn_from(png, spec)
