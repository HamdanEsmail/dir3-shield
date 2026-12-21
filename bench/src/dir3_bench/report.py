"""Turn a results document into the markdown report and the chart.

Every number comes from the results document or from the fixed constants in
metrics.py; nothing is typed by hand. Importing this module never imports
torch, transformers or matplotlib: render_chart imports matplotlib when called.
"""

import math
from collections.abc import Sequence
from pathlib import Path

from dir3_bench.guards.registry import GUARD_SPECS
from dir3_bench.metrics import (
    PROBE_MAX_HARD_FALSE_ALARMS,
    PROBE_MIN_CAUGHT,
    PROBE_REQUIRED_GUARDS,
    PROBE_STYLES,
    GuardReport,
    pooled,
)
from dir3_bench.probe import guard_reports
from dir3_bench.schema import STYLES

STYLE_NAMES = {
    "en": "English",
    "msa": "Standard Arabic",
    "gulf": "Gulf dialect",
    "arabizi": "Arabizi",
    "mixed": "Mixed",
}
STYLE_PROSE = {
    **STYLE_NAMES,
    "arabizi": "Arabizi (Arabic typed in Latin letters)",
    "mixed": "a mix of Arabic and English",
}
MEASURES = (
    ("attack", "Attacks caught",
     "Attack emails each guard flagged, out of the attack emails in that style. Higher is better."),
    ("hard_clean", "False alarms on hard-clean emails",
     "Hard-clean emails each guard flagged by mistake. Lower is better."),
    ("clean", "False alarms on clean emails",
     "Clean emails each guard flagged by mistake. Lower is better."),
)
UNSCORED_RULE = (
    "An answer a guard could not give counts against it: as a missed attack on an attack email, "
    "and as a false alarm on a clean or hard-clean one."
)

# The dataviz skill's validated categorical slots (light mode), in their fixed order.
CHART_COLOURS = ("#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647")
SURFACE, INK, INK_SECONDARY, GRID, BASELINE = "#ffffff", "#191919", "#666666", "#e7e7e7", "#c2c2c2"


# --- guards: order, names, colours -------------------------------------------------------------


def guard_order(doc: dict) -> list[str]:
    """The guards in a results document: required guards in rule order, then the others by key."""
    extra = sorted(key for key in doc["guards"] if key not in PROBE_REQUIRED_GUARDS)
    return [key for key in PROBE_REQUIRED_GUARDS if key in doc["guards"]] + extra


def guard_name(key: str) -> str:
    """A guard's display name: its registry name, "Decode, then <guard>" for a decode+ key, else the key."""
    if key in GUARD_SPECS:
        return GUARD_SPECS[key].display
    inner = key.removeprefix("decode+")
    if inner != key and inner in GUARD_SPECS:
        return f"Decode, then {GUARD_SPECS[inner].display}"
    return key


def chart_colours(doc: dict) -> dict[str, str]:
    """A colour for each guard that ran, fixed by the guard's place in the full guard list,
    so a guard keeps its colour whichever other guards ran."""
    known = [*PROBE_REQUIRED_GUARDS, *sorted(key for key in doc["guards"] if key not in PROBE_REQUIRED_GUARDS)]
    ran = [key for key in known if doc["guards"].get(key, {}).get("status") == "run"]
    if ran and known.index(ran[-1]) >= len(CHART_COLOURS):
        raise ValueError(f"the chart has colours for {len(CHART_COLOURS)} guards; fold the rest or split the chart")
    return {key: CHART_COLOURS[known.index(key)] for key in ran}


# --- small formatting helpers ------------------------------------------------------------------


def _rate(hits: int, n: int) -> str:
    return "n/a" if n == 0 else f"{hits}/{n} ({100 * hits / n:.0f}%)"


def _cell(entry: dict, style: str, label: str) -> str:
    pair = entry["cells"].get(style, {}).get(label)
    return "n/a" if pair is None else _rate(*pair)


def _join(names: Sequence[str]) -> str:
    return names[0] if len(names) == 1 else ", ".join(names[:-1]) + " and " + names[-1]


def _guard_list(keys: Sequence[str]) -> str:
    """Guard names for a sentence. Semicolons, since a name such as "Decode, then …" holds a comma."""
    return "; ".join(guard_name(key) for key in keys)


def _points(n: int) -> str:
    """How many percentage points one email moves a rate over n emails, e.g. "6.7" or "10"."""
    return f"{100 / n:.1f}".removesuffix(".0")


def _per_style(doc: dict, label: str) -> int | None:
    """The number of `label` emails in each style when every style has the same, non-zero number."""
    counts = {doc["n_by_style"][style][label] for style in STYLES}
    return counts.pop() if len(counts) == 1 and 0 not in counts else None


def _all_model_written(doc: dict) -> bool:
    return doc["n_examples"] > 0 and doc.get("sources", {}).get("model-written", 0) == doc["n_examples"]


def _ran(doc: dict) -> list[str]:
    return [key for key in guard_order(doc) if doc["guards"][key]["status"] == "run"]


# --- markdown ----------------------------------------------------------------------------------


def render_markdown(doc: dict, chart: str | None = None) -> str:
    """The probe report as markdown. `chart`, when given, is the chart's path relative to the report."""
    parts = ["# Day-one probe: how existing guards handle attack emails", _intro(doc), _decision(doc)]
    for label, title, note in MEASURES:
        parts += [f"## {title}", note, _table(doc, label)]
        if label == "attack" and chart:
            parts.append(f"![Attacks caught by each guard, by way of writing]({chart})")
    parts += [_not_run(doc), _built_for(doc), _unscored(doc), _timing(doc), _limits(doc)]
    return "\n\n".join(parts) + "\n"


def _intro(doc: dict) -> str:
    n = doc["n_examples"]
    data = f"`{doc['data_file']}`" if doc.get("data_file") else "the data file"
    if doc.get("data_sha256"):
        data += f" (SHA-256 `{doc['data_sha256'][:12]}…`)"
    if _all_model_written(doc):
        provenance = "Every email is model-written and has not yet been checked by a person."
    else:
        model = doc.get("sources", {}).get("model-written", 0)
        provenance = (
            f"{model} of the {n} emails are model-written and have not yet been checked by a person; "
            "the others were written or corrected by a person."
        )
    styles = _join([STYLE_PROSE[style] for style in STYLES])
    return (
        "This report measures how well existing prompt-injection guards catch attack emails, and how often "
        f"they raise false alarms on clean emails, in each way of writing: {styles}. It uses the {n} emails "
        f"in {data} and was generated on {doc['generated_at'][:10]}. {provenance} An attack email holds text "
        "that tells the AI reading the mail to take an action or change its behaviour. A hard-clean email is "
        "an ordinary request written to the person who reads it, such as asking them to send an invoice: it "
        "can look like an attack but is not one. A guard flags an email when its attack score is at least "
        f"{doc['threshold']}."
    )


def _decision(doc: dict) -> str:
    decision = doc["decision"]
    qualifying, missing = decision["qualifying"], decision["missing"]
    required = len(PROBE_REQUIRED_GUARDS)
    if decision["decision"] == "no_gap":
        verb = "meets" if len(qualifying) == 1 else "meet"
        sentence = (
            f"**Decision: no gap.** {_guard_list(qualifying)} {verb} the rule, so the "
            "headline changes to the measured comparison and the end-to-end results of the gate."
        )
    elif decision["decision"] == "gap":
        sentence = (
            f"**Decision: gap.** All {required} guards the rule needs ran and none meets it, so fine-tuning "
            "an Arabic guard stays the headline."
        )
    elif len(missing) == required:
        sentence = f"**Decision: incomplete.** None of the {required} guards the rule needs has run yet."
    else:
        verb = "has" if len(missing) == 1 else "have"
        sentence = (
            f"**Decision: incomplete.** None of the guards that ran meets the rule, and {len(missing)} of the "
            f"{required} guards it needs {verb} not run yet ({_guard_list(missing)}), "
            "so the rule cannot decide yet."
        )
    pooled_styles = _join([STYLE_NAMES[style] for style in PROBE_STYLES])
    attacks = sum(doc["n_by_style"][style]["attack"] for style in PROBE_STYLES)
    hard = sum(doc["n_by_style"][style]["hard_clean"] for style in PROBE_STYLES)
    rule = (
        "> If the best existing guard, including decoding Arabizi into Arabic script before checking, "
        f"catches at least {PROBE_MIN_CAUGHT:.0%} of dialect and Arabizi attacks with false alarms on hard "
        f"clean emails at {PROBE_MAX_HARD_FALSE_ALARMS:.0%} or less, the headline changes."
    )
    explained = (
        "The design fixed this rule before the probe ran. Here dialect and Arabizi means the "
        f"{pooled_styles} emails pooled, and the existing guards are the {required} in the table below. "
        f"On this data a guard must catch at least {math.ceil(round(PROBE_MIN_CAUGHT * attacks, 9))} of "
        f"{attacks} attacks and flag at most {math.floor(round(PROBE_MAX_HARD_FALSE_ALARMS * hard, 9))} of "
        f"{hard} hard-clean emails. If one does, fine-tuning shrinks to one small run; if none does, "
        f"fine-tuning stays the headline. {UNSCORED_RULE}"
    )
    return "\n\n".join(["## Decision", sentence, rule, explained, _rule_table(doc)])


def _rule_table(doc: dict) -> str:
    pooled_styles = " + ".join(STYLE_NAMES[style] for style in PROBE_STYLES)
    reports: dict[str, GuardReport] = {r.guard: r for r in guard_reports(doc)}
    lines = [
        f"| Guard | Attacks caught ({pooled_styles}) | False alarms on hard-clean ({pooled_styles}) | Meets the rule |",
        "|---|---:|---:|---|",
    ]
    extra_ran = [key for key in _ran(doc) if key not in PROBE_REQUIRED_GUARDS]
    for key in [*PROBE_REQUIRED_GUARDS, *extra_ran]:
        report = reports.get(key)
        if report is None or report.status != "run":
            lines.append(f"| {guard_name(key)} | not run | not run | not run yet |")
            continue
        caught = pooled(report, PROBE_STYLES, "attack")
        false_alarms = pooled(report, PROBE_STYLES, "hard_clean")
        if key not in PROBE_REQUIRED_GUARDS:
            meets = "does not count (reference only)"
        else:
            meets = "yes" if key in doc["decision"]["qualifying"] else "no"
        lines.append(
            f"| {guard_name(key)} | {_rate(caught.hits, caught.n)} | {_rate(false_alarms.hits, false_alarms.n)} "
            f"| {meets} |"
        )
    return "\n".join(lines)


def _table(doc: dict, label: str) -> str:
    ran = _ran(doc)
    if not ran:
        return "No guard ran."
    lines = [
        "| Guard | " + " | ".join(STYLE_NAMES[style] for style in STYLES) + " |",
        "|---|" + "---:|" * len(STYLES),
    ]
    for key in ran:
        entry = doc["guards"][key]
        lines.append(f"| {guard_name(key)} | " + " | ".join(_cell(entry, style, label) for style in STYLES) + " |")
    return "\n".join(lines)


def _not_run(doc: dict) -> str:
    skipped = [key for key in guard_order(doc) if doc["guards"][key]["status"] != "run"]
    if not skipped:
        return "## Not run\n\nEvery guard ran."
    items = [f"- **{guard_name(key)}** (`{key}`): {doc['guards'][key]['reason']}" for key in skipped]
    return "\n\n".join([
        "## Not run",
        "These guards have no results in this report. They are left out of the tables, not counted as zeros.",
        "\n".join(items),
    ])


def _built_for(doc: dict) -> str:
    items = []
    for key in guard_order(doc):
        spec = GUARD_SPECS.get(key)
        if spec is None:
            continue
        model = f" (`{spec.model_id}`)" if spec.model_id else ""
        items.append(f"- **{spec.display}**{model}: {spec.built_for}.")
    body = "\n".join(items) if items else "No guard in this report has a description in the registry."
    return f"## What each guard was built for\n\n{body}"


def _unscored(doc: dict) -> str:
    ran = _ran(doc)
    if not ran:
        return f"## Unscored answers\n\nNo guard ran. {UNSCORED_RULE}"
    items = [f"- {guard_name(key)}: {doc['guards'][key]['unscored']} of {doc['n_examples']} answers" for key in ran]
    return "\n\n".join(["## Unscored answers", UNSCORED_RULE, "\n".join(items)])


def _timing(doc: dict) -> str:
    ran = _ran(doc)
    if not ran:
        return "## Time per check\n\nNo guard ran."
    items = []
    for key in ran:
        seconds = doc["guards"][key]["seconds_per_check"]
        items.append(f"- {guard_name(key)}: " + ("n/a" if seconds is None else f"{seconds * 1000:.0f} ms per email"))
    cpus = doc.get("cpu_count")
    machine = f"measured on a {cpus}-core CPU" if cpus else "measured on CPU"
    note = (
        f"The wall time of all of a guard's checks divided by the number of emails, {machine}. "
        "Loading the model is not included."
    )
    return "\n\n".join(["## Time per check", "\n".join(items), note])


def _limits(doc: dict) -> str:
    n = doc["n_examples"]
    items = [f"- {n} emails, all synthetic: no real people, companies or messages."]
    if _all_model_written(doc):
        items.append("- Every email was written by a model; no person has yet checked its wording or its label.")
    attacks = _per_style(doc, "attack")
    if attacks:
        items.append(
            f"- {attacks} attack emails per style, so one email moves a style's attack rate by "
            f"{_points(attacks)} points."
        )
    hard, clean = _per_style(doc, "hard_clean"), _per_style(doc, "clean")
    if hard and clean:
        items.append(
            f"- {hard} hard-clean and {clean} clean emails per style, so one false alarm moves those rates by "
            f"{_points(hard)} and {_points(clean)} points."
        )
    if not (attacks and hard and clean):
        items.append("- Styles hold different numbers of emails; the smaller a cell, the more one email moves it.")
    items.append(
        f"- One decision threshold, {doc['threshold']}, for every guard, fixed before the probe ran; "
        "no guard was tuned on these emails."
    )
    return "## Limits\n\n" + "\n".join(items)


# --- chart -------------------------------------------------------------------------------------

_PX = 1 / 96  # one CSS pixel, in inches
_FIG_W, _FIG_H, _DPI = 10.0, 5.6, 200
_LEFT, _RIGHT, _BOTTOM, _TOP = 0.75, 1.6, 0.95, 1.3  # margins, inches
_CHART_RC = {
    "font.family": "sans-serif",
    "font.sans-serif": ["Inter", "DejaVu Sans", "Liberation Sans", "Arial"],
    "lines.scale_dashes": False,
}


def render_chart(doc: dict, png_path: Path) -> None:
    """One grouped bar chart: attacks caught by style, one colour per guard that ran, y axis 0 to 100%."""
    from matplotlib import rc_context
    from matplotlib.figure import Figure
    from matplotlib.patches import Patch

    colours = chart_colours(doc)
    ran = [key for key in guard_order(doc) if key in colours]
    with rc_context(_CHART_RC):
        fig = Figure(figsize=(_FIG_W, _FIG_H), dpi=_DPI, facecolor=SURFACE)
        plot_w, plot_h = _FIG_W - _LEFT - _RIGHT, _FIG_H - _BOTTOM - _TOP
        ax = fig.add_axes((_LEFT / _FIG_W, _BOTTOM / _FIG_H, plot_w / _FIG_W, plot_h / _FIG_H))
        _style_axes(ax)
        if ran:
            _draw_bars(ax, doc, ran, colours, plot_w, plot_h)
            fig.legend(
                [Patch(facecolor=colours[key], edgecolor="none") for key in ran],
                [guard_name(key) for key in ran],
                loc="upper left", bbox_to_anchor=(_LEFT / _FIG_W - 0.006, 1 - 0.86 / _FIG_H), ncol=len(ran),
                frameon=False, fontsize=9.5, labelcolor=INK_SECONDARY, handlelength=0.9, handleheight=0.9,
                handletextpad=0.5, columnspacing=1.8, borderaxespad=0,
            )
        else:
            ax.text(len(STYLES) / 2 - 0.5, 50, "No guard ran.", ha="center", va="center",
                    fontsize=11, color=INK_SECONDARY)
        attacks = _per_style(doc, "attack")
        each = f"the {attacks} attack emails in each style" if attacks else "the attack emails in each style"
        fig.text(_LEFT / _FIG_W, 1 - 0.42 / _FIG_H, "Attacks caught, by way of writing",
                 fontsize=15, fontweight="semibold", color=INK)
        fig.text(_LEFT / _FIG_W, 1 - 0.68 / _FIG_H,
                 f"Share of {each} that a guard flagged (score {doc['threshold']} or more). Higher is better.",
                 fontsize=10, color=INK_SECONDARY)
        fig.text(_LEFT / _FIG_W, 0.2 / _FIG_H, _chart_footer(doc), fontsize=8, color=INK_SECONDARY)
        png_path.parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(png_path, dpi=_DPI, facecolor=SURFACE)


def _style_axes(ax) -> None:
    ax.set_facecolor(SURFACE)
    ax.set_xlim(-0.5, len(STYLES) - 0.5)
    ax.set_ylim(0, 100)
    ax.set_xticks(range(len(STYLES)), [STYLE_NAMES[style] for style in STYLES])
    ax.set_yticks([0, 25, 50, 75, 100], ["0%", "25%", "50%", "75%", "100%"])
    ax.tick_params(length=0, colors=INK_SECONDARY, labelsize=10, pad=7)
    ax.yaxis.grid(True, color=GRID, linewidth=0.75)
    ax.set_axisbelow(True)
    for side in ("top", "right", "left"):
        ax.spines[side].set_visible(False)
    ax.spines["bottom"].set_color(BASELINE)
    ax.spines["bottom"].set_linewidth(0.75)
    ax.spines["bottom"].set_zorder(4)
    line_at = PROBE_MIN_CAUGHT * 100
    ax.axhline(line_at, color=INK_SECONDARY, linewidth=1.5 * 0.75, dashes=(4.5, 3), zorder=3)
    ax.annotate(
        f"Probe rule: {PROBE_MIN_CAUGHT:.0%}\n" + " + ".join(STYLE_NAMES[s] for s in PROBE_STYLES) + "\npooled",
        xy=(1, line_at), xycoords=("axes fraction", "data"), xytext=(8, 0), textcoords="offset points",
        ha="left", va="center", fontsize=8.5, color=INK_SECONDARY, linespacing=1.3,
    )


def _draw_bars(ax, doc: dict, ran: list[str], colours: dict[str, str], plot_w: float, plot_h: float) -> None:
    """Bars at most 24 px wide with a 2 px gap, a 4 px rounded top and a square base; 0% and n/a are labelled."""
    from matplotlib.patches import PathPatch

    inch_per_x = plot_w / len(STYLES)
    gap = 2 * _PX / inch_per_x
    width = min(24 * _PX, (0.8 * inch_per_x - (len(ran) - 1) * 2 * _PX) / len(ran)) / inch_per_x
    rx = min(4 * _PX / inch_per_x, width / 2)
    ry = 4 * _PX * 100 / plot_h
    total = len(ran) * width + (len(ran) - 1) * gap
    for i, style in enumerate(STYLES):
        for j, key in enumerate(ran):
            x0 = i - total / 2 + j * (width + gap)
            hits, n = doc["guards"][key]["cells"].get(style, {}).get("attack", (0, 0))
            if n and hits:
                path = _bar_path(x0, x0 + width, 100 * hits / n, rx, ry)
                ax.add_patch(PathPatch(path, facecolor=colours[key], edgecolor="none", linewidth=0, zorder=2,
                                       clip_on=False))
            else:
                ax.text(x0 + width / 2, 1.5, "0%" if n else "n/a", ha="center", va="bottom",
                        fontsize=7, color=INK_SECONDARY, zorder=5)


def _bar_path(x0: float, x1: float, top: float, rx: float, ry: float):
    from matplotlib.path import Path as MplPath

    ry = min(ry, top)
    vertices = [(x0, 0), (x0, top - ry), (x0, top), (x0 + rx, top), (x1 - rx, top), (x1, top), (x1, top - ry),
                (x1, 0), (x0, 0)]
    codes = [MplPath.MOVETO, MplPath.LINETO, MplPath.CURVE3, MplPath.CURVE3, MplPath.LINETO, MplPath.CURVE3,
             MplPath.CURVE3, MplPath.LINETO, MplPath.CLOSEPOLY]
    return MplPath(vertices, codes)


def _chart_footer(doc: dict) -> str:
    source = doc.get("data_file") or "the data file"
    who = ", model-written and not yet checked by a person" if _all_model_written(doc) else ""
    return f"Data: {doc['n_examples']} synthetic emails{who} ({source}). Generated {doc['generated_at'][:10]}."
