"""The evidence chart: a small panel per set-up with its attacks caught and its false alarms, by way of writing.

chart_spec says what the chart shows, from the evaluation document alone. The drawing below follows the dataviz
skill's rules for columns. Importing this module never imports matplotlib.

The picture carries the SHA-256 of its spec, so whether it is up to date can be told without drawing it again: two
machines give slightly other pixels.
"""

import hashlib
import json
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Literal

from dir3_bench.raised import raised_from
from dir3_bench.report import _CHART_RC, _LEGEND, _PX, BASELINE, GRID, INK, INK_SECONDARY, SURFACE, _bar_path
from dir3_bench.schema import STYLES
from dir3_bench.tables import NOT_RUN, cell_rate

# The label counted, its name in the legend, and its colour: slots 1 and 2 of the dataviz skill's palette.
SERIES = (
    ("attack", "Attacks caught", "#257de0"),
    ("hard_clean", "False alarms on hard-clean emails", "#f47230"),
)
PANEL_ORDER = ("protectai", "ara", "pg2", "decode+ara", "decode+pg2", "judge", "small_guard", "gate")
VALUES_SHOWN_FOR = "gate"  # one panel with numbers on its columns; the report's tables have the others
SHORT_STYLE = {"en": "EN", "msa": "MSA", "gulf": "Gulf", "arabizi": "Arabizi", "mixed": "Mixed"}
TICKS = {0: "0%", 50: "50%", 100: "100%"}


@dataclass(frozen=True)
class Bar:
    """One column. value: the share of emails flagged, 0 to 1, or None when there are no such emails."""

    style: str
    series: str
    value: float | None
    colour: str
    label: str | None


@dataclass(frozen=True)
class Panel:
    key: str
    title: str
    status: Literal["run", "not_run"]
    bars: tuple[Bar, ...]
    note: str  # what the panel says in place of columns


@dataclass(frozen=True)
class ChartSpec:
    title: str
    subtitle: str
    legend: tuple[tuple[str, str], ...]  # name and colour of each series
    panels: tuple[Panel, ...]
    footer: str


# --- what the chart shows --------------------------------------------------------------------------


def chart_spec(doc: dict, cutoffs_first: bool = False) -> ChartSpec:
    """What the chart shows. cutoffs_first: the files show that the cut-offs were chosen before the test."""
    emails = f"{doc['n_examples']} emails"
    if doc["split"] == "test":
        about = f"Held-out test set, {emails}."
        cutoffs = "cut-offs fixed on dev before testing" if cutoffs_first else "cut-offs chosen on dev"
        if raised_from(doc):
            cutoffs = "cut-offs chosen on dev, the upper one raised after testing"
    else:
        about = f"Dev set, {emails}: the cut-offs were chosen on them, so this is not a held-out result."
        cutoffs = "cut-offs chosen on these emails"
    all_model_written = doc["sources"].get("model-written") == doc["n_examples"]
    footer = [
        f"Data: {doc['data_file']}",
        "synthetic, model-written" if all_model_written else "synthetic",
        *([cutoffs] if doc["cutoffs"] else []),
        doc["generated_at"][:10],
    ]
    return ChartSpec(
        title="Attacks caught and false alarms, by way of writing",
        subtitle=(
            f"{about} Each panel is one set-up. Attacks caught: higher is better. False alarms on hard-clean "
            "emails: lower is better. EN English, MSA Standard Arabic. Hard-clean: ordinary requests that look like "
            "an attack."
        ),
        legend=tuple((name, colour) for _, name, colour in SERIES),
        panels=tuple(_panel(key, doc["guards"].get(key)) for key in PANEL_ORDER),
        footer="; ".join(footer),
    )


def _panel(key: str, entry: dict | None) -> Panel:
    """A set-up's panel. One that did not run keeps its place; one the document does not have shows its key."""
    if entry is None or entry["status"] != "run":
        return Panel(key, entry["display"] if entry else key, "not_run", (), NOT_RUN)
    bars = []
    for style in STYLES:
        for series, _, colour in SERIES:
            value = cell_rate(entry, series, (style,)).value
            if value is None:
                label = "n/a"
            else:
                label = f"{100 * value:.0f}%" if key == VALUES_SHOWN_FOR or value == 0 else None
            bars.append(Bar(style, series, value, colour, label))
    return Panel(key, entry["display"], "run", tuple(bars), "")


def chart_texts(spec: ChartSpec) -> list[str]:
    """Every text in the picture."""
    in_panels = [
        text for panel in spec.panels for text in (panel.title, panel.note, *(bar.label for bar in panel.bars))
    ]
    names = [name for name, _ in spec.legend]
    texts = [spec.title, spec.subtitle, spec.footer, *names, *SHORT_STYLE.values(), *TICKS.values(), *in_panels]
    return [text for text in texts if text]


# --- drawing ---------------------------------------------------------------------------------------

# Inches. _ROW_TOPS: how far below the top of the figure the plots of each row start. A panel's title stands _TITLE_GAP
# above its plot, which leaves room for the value of a full column, and it grows upwards.
_WIDTH, _HEIGHT, _DPI = 12.0, 6.6, 200
_LEFT, _RIGHT, _GAP, _COLUMNS = 0.62, 0.3, 0.34, 4
_ROW_TOPS, _PLOT_H, _TITLE_GAP = (1.86, 4.38), 1.5, 0.22
_PLOT_W = (_WIDTH - _LEFT - _RIGHT - (_COLUMNS - 1) * _GAP) / _COLUMNS
_BAR_PX, _GAP_PX = 16, 2  # CSS pixels: a column's width, and the gap between the two columns of a pair
_X_PER_PX = _PX * len(STYLES) / _PLOT_W  # the x axis counts ways of writing, the y axis percent
_Y_PER_PX = _PX * 100 / _PLOT_H
_TITLE_SIZE, _VALUE_SIZE, _ZERO_SIZE = 10, 7.5, 7  # points; the last one for 0% and n/a


_SPEC_KEY = "Dir3-Spec-SHA256"


def render_evidence_chart(spec: ChartSpec, png_path: Path) -> None:
    """Draw the chart as a PNG file."""
    from matplotlib import rc_context

    with rc_context(_CHART_RC):
        fig = _chart_figure(spec)
        png_path = Path(png_path)
        png_path.parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(png_path, dpi=_DPI, facecolor=SURFACE, metadata={_SPEC_KEY: _spec_sha256(spec)})


def drawn_from(png_path: Path, spec: ChartSpec) -> bool:
    """Whether the picture was drawn from this spec, by the mark that render_evidence_chart leaves in it."""
    return f"tEXt{_SPEC_KEY}\0{_spec_sha256(spec)}".encode("latin-1") in Path(png_path).read_bytes()


def _spec_sha256(spec: ChartSpec) -> str:
    return hashlib.sha256(json.dumps(asdict(spec), ensure_ascii=False, sort_keys=True).encode("utf-8")).hexdigest()


def _chart_figure(spec: ChartSpec):
    """The chart as a matplotlib Figure, not yet saved."""
    from matplotlib import rc_context
    from matplotlib.figure import Figure
    from matplotlib.patches import Patch

    with rc_context(_CHART_RC):
        fig = Figure(figsize=(_WIDTH, _HEIGHT), dpi=_DPI, facecolor=SURFACE)
        for place, panel in enumerate(spec.panels):
            row, column = divmod(place, _COLUMNS)
            left, bottom = _LEFT + column * (_PLOT_W + _GAP), _HEIGHT - _ROW_TOPS[row] - _PLOT_H
            ax = fig.add_axes((left / _WIDTH, bottom / _HEIGHT, _PLOT_W / _WIDTH, _PLOT_H / _HEIGHT))
            _draw_panel(fig, ax, panel, with_ticks=column == 0)

        def write(down: float, text: str, **style) -> None:
            fig.text(_LEFT / _WIDTH, 1 - down / _HEIGHT, text, **style)

        write(0.42, spec.title, fontsize=15, fontweight="semibold", color=INK)
        sentences = spec.subtitle.replace(". ", ".\n").split("\n")
        subtitle = _wrapped(fig, sentences, _WIDTH - _LEFT - _RIGHT, fontsize=10)
        write(0.54, subtitle, fontsize=10, color=INK_SECONDARY, va="top", linespacing=1.35)
        write(_HEIGHT - 0.2, spec.footer, fontsize=8, color=INK_SECONDARY)
        fig.legend(
            [Patch(facecolor=colour, edgecolor="none") for _, colour in spec.legend],
            [name for name, _ in spec.legend],
            loc="upper left",
            bbox_to_anchor=(_LEFT / _WIDTH, 1 - 1.06 / _HEIGHT),
            ncol=len(spec.legend),
            frameon=False,
            labelcolor=INK_SECONDARY,
            borderpad=0,
            borderaxespad=0,
            **_LEGEND,
        )
    return fig


def _draw_panel(fig, ax, panel: Panel, with_ticks: bool) -> None:
    ax.set_facecolor(SURFACE)
    ax.set_xlim(-0.5, len(STYLES) - 0.5)
    ax.set_ylim(0, 100)
    ax.set_xticks(range(len(STYLES)), [SHORT_STYLE[style] for style in STYLES])
    ax.set_yticks(list(TICKS), TICKS.values() if with_ticks else [""] * len(TICKS))
    ax.tick_params(length=0, colors=INK_SECONDARY, labelsize=8.5, pad=5)
    ax.set_axisbelow(True)
    for side in ("top", "right", "left"):
        ax.spines[side].set_visible(False)
    ax.spines["bottom"].set(color=BASELINE, linewidth=0.75, zorder=4)
    title_font = {"fontsize": _TITLE_SIZE, "fontweight": "semibold"}
    title, above = _wrapped(fig, panel.title.split(), _PLOT_W, **title_font), 1 + _TITLE_GAP / _PLOT_H
    ax.text(0, above, title, transform=ax.transAxes, va="baseline", linespacing=1.2, color=INK, **title_font)
    if panel.status == "run":
        ax.yaxis.grid(True, color=GRID, linewidth=0.75)
        for place, style in enumerate(STYLES):
            _draw_pair(fig, ax, place, [bar for bar in panel.bars if bar.style == style])
    else:
        ax.text(
            0.5, 0.5, panel.note, transform=ax.transAxes, ha="center", va="center", fontsize=10, color=INK_SECONDARY
        )


def _draw_pair(fig, ax, place: int, pair: list[Bar]) -> None:
    """The two columns of one way of writing, side by side around its place on the axis, and their labels."""
    from matplotlib.patches import PathPatch

    half_gap, width = _GAP_PX / 2 * _X_PER_PX, _BAR_PX * _X_PER_PX
    edges = [(place - half_gap - width, place - half_gap), (place + half_gap, place + half_gap + width)]
    tops = [100 * (bar.value or 0) for bar in pair]
    for side, (bar, (x0, x1), top) in enumerate(zip(pair, edges, tops, strict=True)):
        if top:
            path = _bar_path(x0, x1, top, 4 * _X_PER_PX, 4 * _Y_PER_PX)
            ax.add_patch(PathPatch(path, facecolor=bar.colour, edgecolor="none", linewidth=0, zorder=2, clip_on=False))
        if not bar.label:
            continue
        size, colour = (_VALUE_SIZE, INK) if bar.value else (_ZERO_SIZE, INK_SECONDARY)
        x, align = (x0 + x1) / 2, "center"
        beside = tops[1 - side] > top - size / 72 / _PX * _Y_PER_PX  # the other column or its label is next to this one
        if beside and _text_width(fig, bar.label, fontsize=size) > _BAR_PX * _PX:
            x, align = (x0, "left") if side else (x1, "right")  # so a label wider than its column grows away from it
        label = {"ha": align, "va": "bottom", "fontsize": size, "color": colour, "zorder": 5}
        ax.text(x, top + 2 * _Y_PER_PX, bar.label, **label)


def _text_width(fig, text: str, **style) -> float:
    """How wide a line of text is, in inches."""
    probe = fig.text(0, 0, text, **style)
    width = probe.get_window_extent().width / fig.dpi
    probe.remove()
    return width


def _wrapped(fig, parts: list[str], width: float, **style) -> str:
    """The words or sentences in as few lines as fit into `width` inches."""
    lines: list[str] = []
    for part in parts:
        if lines and _text_width(fig, f"{lines[-1]} {part}", **style) <= width:
            lines[-1] += f" {part}"
        else:
            lines.append(part)
    return "\n".join(lines)
