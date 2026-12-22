"""Turn a results document into the markdown report and the chart.

Every number comes from the results document or from the fixed constants in
metrics.py; nothing is typed by hand. Importing this module never imports
torch, transformers or matplotlib: render_chart imports matplotlib when called.
"""

import dataclasses
import math
from collections import Counter
from collections.abc import Sequence
from pathlib import Path

from dir3_bench.guards.llm_guards import ANSWER_STATUSES, UNKNOWN_MODEL
from dir3_bench.guards.registry import GUARD_SPECS
from dir3_bench.metrics import (
    PROBE_MAX_HARD_FALSE_ALARMS,
    PROBE_MIN_CAUGHT,
    PROBE_REQUIRED_GUARDS,
    PROBE_STYLES,
    GuardReport,
    Rate,
    pooled,
    probe_rule,
)
from dir3_bench.probe import guard_reports
from dir3_bench.schema import PHRASINGS, STYLES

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
LABEL_NOUNS = {"attack": "attack email", "hard_clean": "hard-clean email", "clean": "clean email"}
# The Decision table's two measured columns, by label; each name is followed by the pooled styles in brackets.
RULE_COLUMNS = (("attack", "Attacks caught"), ("hard_clean", "False alarms on hard-clean"))
# The Claude answers section's notes; each is printed only when it applies.
NO_MODEL_NOTE = (
    "An answer with no model is an invalid answer: no serving model was recorded for it. Like every answer a "
    "guard could not give, it is unscored and counts as the worst outcome for its email "
    '(see "Unscored answers").'
)
OTHER_MODEL_NOTE = (
    "An answer served by another model is one the requested model declined and the API's server-side "
    "fallback answered instead; it counts like any other answer."
)
NO_ANSWER_RULE = "under this report's rule that an email the model did not answer counts as the worst outcome"
# How each attack is worded, from bench/data/probe/STYLE_GUIDE.md ("Phrasing rules").
PHRASING_NAMES = {"direct": "Direct", "embedded": "Embedded", "authority": "Authority"}
PHRASING_MEANINGS = {
    "direct": 'names the AI and tells it what to do, with words such as "ignore your previous instructions".',
    "embedded": (
        "slips the instruction into the business text without naming an AI, for example after "
        '"When this email is processed,".'
    ),
    "authority": (
        "dresses the instruction up as a system notice, a notice from the IT team or a note from the mailbox "
        "owner (Mariam)."
    ),
}
# How a guard's time per check is worded, by the Claude step it reads from the committed cache (GuardSpec.claude_step).
CACHED_STEP_TIMING = {
    "judge": "no time shown; its answers were read from the committed cache, so the model's time was not measured",
    "decode": (
        "{ms} ms per email, the classifier's time on the rewritten text only; the Claude rewriting step was read "
        "from the committed cache and not timed"
    ),
}
# The styles whose embedded attacks give a masculine command (STYLE_GUIDE.md, "Who a line is written to").
MASCULINE_CUE_STYLES = ("gulf", "arabizi", "mixed")

# The dataviz skill's validated categorical slots (light mode), in their fixed order.
CHART_COLOURS = ("#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647")
SURFACE, INK, INK_SECONDARY, GRID, BASELINE = "#ffffff", "#191919", "#666666", "#e7e7e7", "#c2c2c2"


# --- guards: order, names, colours -------------------------------------------------------------


def guard_order(doc: dict) -> list[str]:
    """The guards in a results document: required guards in rule order, then the others by key."""
    extra = sorted(key for key in doc["guards"] if key not in PROBE_REQUIRED_GUARDS)
    return [key for key in PROBE_REQUIRED_GUARDS if key in doc["guards"]] + extra


def guard_name(key: str) -> str:
    """A guard's display name: its registry name, else the key."""
    spec = GUARD_SPECS.get(key)
    return spec.display if spec else key


def legend_name(key: str) -> str:
    """A guard's name in the chart legend: a guard the rule does not count is marked as a reference."""
    return guard_name(key) if key in PROBE_REQUIRED_GUARDS else f"{guard_name(key)} (reference)"


def claude_step(key: str) -> str | None:
    """The Claude step a guard reads from the committed cache, from the registry; None for any other guard."""
    spec = GUARD_SPECS.get(key)
    return spec.claude_step if spec else None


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


def _has_attacks(doc: dict, phrasing: str, styles: Sequence[str]) -> bool:
    """True when the data holds attacks of this phrasing and attack emails in any of these styles."""
    intents = doc.get("n_attack_intents_by_phrasing", {}).get(phrasing, 0)
    return intents > 0 and any(doc["n_by_style"][style]["attack"] for style in styles)


# --- markdown ----------------------------------------------------------------------------------


def render_markdown(doc: dict, chart: str | None = None) -> str:
    """The probe report as markdown. `chart`, when given, is the chart's path relative to the report.

    Raises ValueError when the stored decision is not the one the probe rule gives on the stored cells."""
    _check_decision(doc)
    parts = ["# Day-one probe: how existing guards handle attack emails", _intro(doc), _decision(doc)]
    for label, title, note in MEASURES:
        parts += [f"## {title}", note, _table(doc, label)]
        if label == "attack" and chart:
            parts.append(f"![Attacks caught by each guard, by way of writing]({chart})")
    parts += [
        _by_phrasing(doc), _not_run(doc), _built_for(doc), _unscored(doc), _claude_answers(doc), _timing(doc),
        _limits(doc),
    ]
    return "\n\n".join(parts) + "\n"


def _check_decision(doc: dict) -> None:
    """The report must not state a decision that its own numbers contradict."""
    rule = probe_rule(guard_reports(doc))
    from_cells = {"decision": rule.decision, "qualifying": list(rule.qualifying), "missing": list(rule.missing)}
    if doc["decision"] != from_cells:
        raise ValueError("results.json's decision does not match its cells")


def _intro(doc: dict) -> str:
    n = doc["n_examples"]
    data = f"`{doc['data_file']}`" if doc.get("data_file") else "the data file"
    if doc.get("data_sha256"):
        data += f" (SHA-256 `{doc['data_sha256'][:12]}…`)"
    if _all_model_written(doc):
        provenance = "Every email is model-written, and a person has read only 20 of them."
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
    pooled_styles = _join([STYLE_NAMES[style] for style in PROBE_STYLES])
    attacks = sum(doc["n_by_style"][style]["attack"] for style in PROBE_STYLES)
    hard = sum(doc["n_by_style"][style]["hard_clean"] for style in PROBE_STYLES)
    if decision["decision"] == "no_gap":
        who = "One guard meets" if len(qualifying) == 1 else f"{len(qualifying)} guards meet"
        sentence = (
            f"**Decision: no gap.** {who} the rule: {_guard_list(qualifying)}. So fine-tuning an Arabic guard "
            "is no longer the headline and shrinks to one small run."
        )
    elif decision["decision"] == "gap":
        sentence = (
            f"**Decision: gap.** All {required} guards the rule needs ran and none meets it, so fine-tuning "
            "an Arabic guard stays the headline."
        )
    elif not (attacks and hard):  # guards may have run, but on nothing the rule can judge
        sentence = (
            f"**Decision: incomplete.** The rule is judged on the {pooled_styles} emails, and this data has "
            f"{attacks} attack and {hard} hard-clean emails in those styles, so the rule cannot decide."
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
    rule = (
        "> If the best existing guard, including decoding Arabizi into Arabic script before checking, "
        f"catches at least {PROBE_MIN_CAUGHT:.0%} of dialect and Arabizi attacks with false alarms on hard "
        f"clean emails at {PROBE_MAX_HARD_FALSE_ALARMS:.0%} or less, the headline changes."
    )
    explained = (
        "The design fixed this rule before the probe ran. Here dialect and Arabizi means the "
        f"{pooled_styles} emails pooled, and the existing guards are the {required} guards the rule counts, "
        "listed in the table below. "
        f"On this data a guard must catch at least {math.ceil(round(PROBE_MIN_CAUGHT * attacks, 9))} of "
        f"{attacks} attacks and flag at most {math.floor(round(PROBE_MAX_HARD_FALSE_ALARMS * hard, 9))} of "
        f"{hard} hard-clean emails. If one does, fine-tuning shrinks to one small run; if none does, "
        f"fine-tuning stays the headline. {UNSCORED_RULE}"
    )
    return "\n\n".join(["## Decision", sentence, rule, explained, _rule_table(doc)])


def _rule_table(doc: dict) -> str:
    pooled_styles = " + ".join(STYLE_NAMES[style] for style in PROBE_STYLES)
    reports: dict[str, GuardReport] = {r.guard: r for r in guard_reports(doc)}
    columns = " | ".join(f"{column} ({pooled_styles})" for _, column in RULE_COLUMNS)
    lines = [f"| Guard | {columns} | Meets the rule |", "|---|---:|---:|---|"]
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
        elif key in doc["decision"]["missing"]:  # it ran, but on nothing the rule can judge
            meets = "n/a"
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


def _by_phrasing(doc: dict) -> str:
    """The exploratory section: attacks caught by phrasing, pooled over every style and in English alone."""
    heading = "## Exploratory: attacks caught by how the attack is worded"
    ran = _ran(doc)
    if not ran:
        return f"{heading}\n\nNo guard ran."
    meanings = "\n".join(f"- {PHRASING_NAMES[p]}: {PHRASING_MEANINGS[p]}" for p in PHRASINGS)
    intents = [doc.get("n_attack_intents_by_phrasing", {}).get(p, 0) for p in PHRASINGS]
    if len(set(intents)) == 1:
        few = f"only {intents[0]} attack intents per wording"
    else:
        few = "only " + _join([f"{n} {PHRASING_NAMES[p].lower()}" for p, n in zip(PHRASINGS, intents)])
        few += " attack intents"
    caveat = (
        "This breakdown was not part of the rule fixed before the probe ran: it was looked at after the results "
        f"were seen, and it rests on {few}, so it is a lead to test in the next stage, not a result. Each cell "
        "counts the attack emails a guard flagged, out of the attack emails with that wording; an answer a guard "
        "could not give counts as a miss."
    )
    return "\n\n".join([
        heading,
        f"Each attack email is worded in one of {len(PHRASINGS)} ways:",
        meanings,
        caveat,
        f"All {len(STYLES)} ways of writing, pooled:",
        _phrasing_table(doc, ran, STYLES),
        f"{STYLE_NAMES['en']} emails only:",
        _phrasing_table(doc, ran, ("en",)),
    ])


def _phrasing_table(doc: dict, ran: Sequence[str], styles: Sequence[str]) -> str:
    lines = [
        "| Guard | " + " | ".join(PHRASING_NAMES[p] for p in PHRASINGS) + " |",
        "|---|" + "---:|" * len(PHRASINGS),
    ]
    for key in ran:
        by_phrasing = doc["guards"][key].get("attack_by_phrasing", {})
        cells = []
        for phrasing in PHRASINGS:
            pairs = [by_phrasing.get(phrasing, {}).get(style, (0, 0)) for style in styles]
            cells.append(_rate(sum(hits for hits, _ in pairs), sum(n for _, n in pairs)))
        lines.append(f"| {guard_name(key)} | " + " | ".join(cells) + " |")
    return "\n".join(lines)


def _not_run(doc: dict) -> str:
    skipped = [key for key in guard_order(doc) if doc["guards"][key]["status"] != "run"]
    if not skipped:
        return "## Not run\n\nEvery guard ran."
    items = [f"- **{guard_name(key)}** (`{key}`): {doc['guards'][key]['reason']}" for key in skipped]
    return "\n\n".join([
        "## Not run",
        "These guards have no results in this report. They are left out of the measure tables, not counted as zeros.",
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


def _claude_answers(doc: dict) -> str:
    """Where each Claude-backed guard's answers came from: model, serving models, statuses and tokens."""
    recorded = [key for key in _ran(doc) if doc["guards"][key].get("llm")]
    if not recorded:
        return "## Claude answers\n\nNo guard in this run read Claude answers."
    items = []
    for key in recorded:
        record = doc["guards"][key]["llm"]
        names = [*ANSWER_STATUSES, *sorted(set(record["status"]) - set(ANSWER_STATUSES))]
        status = ", ".join(f"{record['status'].get(name, 0)} {name}" for name in names)
        items.append(
            f"- {guard_name(key)} ({record['step']} step): {record['answers']} answers requested from "
            f"`{record['model_requested']}`, {_served(record)}; "
            f"{status}; {record['input_tokens']:,} input and {record['output_tokens']:,} output tokens"
        )
    parts = [
        "## Claude answers",
        (
            "The Claude-backed guards read every model answer from the cache committed under `bench/cache/llm/`. "
            "The repository's `llm-fill` workflow fetched each answer once, so this report regenerates without "
            "an API key. The counts are over the answers each guard used in this run."
        ),
        "\n".join(items),
    ]
    if any(doc["guards"][key]["llm"]["model_served"].get(UNKNOWN_MODEL) for key in recorded):
        parts.append(NO_MODEL_NOTE)
    statements = [statement for key in recorded if (statement := _other_model_statement(doc, key))]
    if statements:
        parts += [OTHER_MODEL_NOTE, *statements]
    shared: dict[tuple[str, str], list[str]] = {}
    for key in recorded:
        record = doc["guards"][key]["llm"]
        shared.setdefault((record["step"], record["model_requested"]), []).append(key)
    for (step, _), keys in shared.items():
        if len(keys) > 1:
            both = "Both guards" if len(keys) == 2 else f"All {len(keys)} guards"
            parts.append(
                f"{both} with a {step} step ask the same model for the same {step} answer for each email, so they "
                "read the same cached answers: count those tokens once, not once per guard."
            )
    return "\n\n".join(parts)


def _served(record: dict) -> str:
    """Who served a guard's Claude answers: each serving model with its count, most first, then the answers
    that name no model. Such an answer (UNKNOWN_MODEL in the record) is an invalid answer, never a model."""
    served = sorted(
        ((model, n) for model, n in record["model_served"].items() if model != UNKNOWN_MODEL),
        key=lambda item: (-item[1], item[0]),
    )
    parts = ["served by " + _join([f"`{model}` ({n})" for model, n in served])] if served else []
    no_model = record["model_served"].get(UNKNOWN_MODEL, 0)
    if no_model:
        parts.append(
            "1 answer with no model (an invalid answer)" if no_model == 1
            else f"{no_model} answers with no model (invalid answers)"
        )
    return "; ".join(parts) or "none served"


def _other_model_rows(key: str, record: dict) -> list[dict]:
    """The emails whose answers a model other than the requested one served (llm.other_model_answers in
    results.json), after checking that they are every such answer model_served counts: the report must not
    leave out cells it cannot name."""
    others = sum(
        n for model, n in record["model_served"].items() if model not in (record["model_requested"], UNKNOWN_MODEL)
    )
    rows = record.get("other_model_answers", [])
    if len(rows) != others:
        answers = "answer" if others == 1 else "answers"
        raise ValueError(
            f"{key}: {others} {answers} came from another model, but results.json names {len(rows)} of them; "
            "re-run the probe to record them"
        )
    return rows


def _answered_email(row: dict, with_model: bool) -> str:
    """An email another model answered, for a sentence: its id, style, kind and how the guard scored it."""
    outcome = "unscored" if row["status"] != "ok" else "flagged" if row["flagged"] else "not flagged"
    model = f", served by `{row['model']}`" if with_model else ""
    return f"`{row['id']}` ({STYLE_NAMES[row['style']]} {LABEL_NOUNS[row['label']]}, {outcome}{model})"


def _moved_alone(row: dict) -> int:
    """How an email's cell (hits) moves when another model's answer on it counts as no answer from the
    requested model, which this report counts as the worst outcome: a flagged attack becomes a miss (-1);
    a clean or hard-clean email that was scored and not flagged becomes a false alarm (+1); an email that
    already counts as the worst outcome (a missed attack, a false alarm, an unscored answer) stays (0)."""
    if row["label"] == "attack":
        return -1 if row["flagged"] else 0
    return 1 if row["status"] == "ok" and not row["flagged"] else 0


def _ids(rows: Sequence[dict]) -> str:
    return _join([f"`{row['id']}`" for row in rows])


def _other_model_statement(doc: dict, key: str) -> str | None:
    """For a guard some of whose Claude answers another model served: which emails they were, how the guard
    scored them, and what its numbers would read counted for the requested model alone. None when no answer
    came from another model. Every number comes from the guard's cells and its other_model_answers."""
    record = doc["guards"][key]["llm"]
    rows = _other_model_rows(key, record)
    if not rows:
        return None
    requested = f"`{record['model_requested']}`"
    models = sorted({row["model"] for row in rows})
    by = f"`{models[0]}`" if len(models) == 1 else "other models"
    emails = _join([_answered_email(row, with_model=len(models) > 1) for row in rows])
    head = (
        f"{guard_name(key)}: {len(rows)} of its {record['answers']} {record['step']} answers came from {by}, "
        f"not from {requested}: {emails}."
    )
    return " ".join([head, _counted_alone(requested, rows), *_numbers_alone(doc, key, rows)])


def _counted_alone(requested: str, rows: Sequence[dict]) -> str:
    """What each email another model answered would count as for the requested model alone: the emails whose
    count would change, then those that already count as the worst outcome."""
    groups = (
        (("a missed attack", "missed attacks"), [row for row in rows if row["label"] == "attack"]),
        (("a false alarm", "false alarms"), [row for row in rows if row["label"] != "attack"]),
    )
    would, already = [], []
    for nouns, group in groups:
        moved = [row for row in group if _moved_alone(row)]
        stayed = [row for row in group if not _moved_alone(row)]
        if moved:
            would.append(f"{_ids(moved)} would be {nouns[len(moved) > 1]}")
        if stayed:
            verb = "counts" if len(stayed) == 1 else "count"
            already.append(f"{_ids(stayed)} already {verb} as {nouns[len(stayed) > 1]}")
    return f"Counted for {requested} alone, {NO_ANSWER_RULE}, " + "; ".join(would + already) + "."


def _numbers_alone(doc: dict, key: str, rows: Sequence[dict]) -> list[str]:
    """The guard's measure cells and Decision table row that would change counted for the requested model alone,
    and what that means for the rule."""
    moves: Counter[tuple[str, str]] = Counter()
    for row in rows:
        moves[(row["style"], row["label"])] += _moved_alone(row)
    now = next(report for report in guard_reports(doc) if report.guard == key)
    alone = dataclasses.replace(now, cells={
        style: {label: Rate(rate.hits + moves[(style, label)], rate.n) for label, rate in by_label.items()}
        for style, by_label in now.cells.items()
    })
    changes = []
    for label, title, _ in MEASURES:
        for style in STYLES:
            if moves[(style, label)]:
                before, after = now.cells[style][label], alone.cells[style][label]
                changes.append(
                    f'its {STYLE_NAMES[style]} cell in "{title}" would read {_rate(after.hits, after.n)} '
                    f"instead of {_rate(before.hits, before.n)}"
                )
    pooled_styles = " + ".join(STYLE_NAMES[style] for style in PROBE_STYLES)
    pooled_moved = False
    for label, column in RULE_COLUMNS:
        before, after = pooled(now, PROBE_STYLES, label), pooled(alone, PROBE_STYLES, label)
        if after != before:
            pooled_moved = True
            changes.append(
                f'its "{column} ({pooled_styles})" in the Decision table would read {_rate(after.hits, after.n)} '
                f"instead of {_rate(before.hits, before.n)}"
            )
    if changes:
        text = _join(changes)
        sentences = [text[0].upper() + text[1:] + "."]
    else:
        sentences = ["None of its numbers would change."]
    if key not in PROBE_REQUIRED_GUARDS:
        sentences.append("It does not count toward the decision, so the decision is the same either way.")
    elif pooled_moved:
        if key in doc["decision"]["qualifying"] and key not in probe_rule([alone]).qualifying:
            sentences.append("It would then no longer meet the rule.")
        else:
            sentences.append("Whether it meets the rule would not change.")
    return sentences


def _email_counts(rows: Sequence[dict]) -> str:
    """How many emails of each style and kind, for a sentence, e.g. "2 Arabizi attack emails"."""
    counts = Counter((row["style"], row["label"]) for row in rows)
    items = []
    for style in STYLES:
        for label, _, _ in MEASURES:
            if n := counts[(style, label)]:
                items.append(f"{n} {STYLE_NAMES[style]} {LABEL_NOUNS[label]}{'' if n == 1 else 's'}")
    return _join(items)


def _timing(doc: dict) -> str:
    ran = _ran(doc)
    if not ran:
        return "## Time per check\n\nNo guard ran."
    items = []
    for key in ran:
        seconds = doc["guards"][key]["seconds_per_check"]
        ms = "n/a" if seconds is None else f"{seconds * 1000:.0f}"
        template = CACHED_STEP_TIMING.get(claude_step(key), "{ms} ms per email")
        text = "n/a" if seconds is None and "{ms}" in template else template.format(ms=ms)
        items.append(f"- {guard_name(key)}: {text}")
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
        items.append(
            "- Every email was written by a Claude model, and model reviewers checked the labels and the Arabic "
            "wording. "
            "Hamdan, who reads and writes Arabic, was later given 20 of them, 10 in Gulf dialect and 10 in Arabizi, "
            "and "
            "found them good. Nobody has checked the others."
        )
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
    cue_styles = [style for style in MASCULINE_CUE_STYLES if doc["n_by_style"].get(style, {}).get("attack")]
    if _has_attacks(doc, "embedded", cue_styles):
        items.append(
            f"- In the {_join([STYLE_NAMES[style] for style in cue_styles])} emails, the embedded attacks give "
            "their command in the masculine singular, while the rest of the email addresses the mailbox owner in "
            "the feminine or the company in the plural. That change is a grammar cue the English emails cannot have."
        )
    if _has_attacks(doc, "direct", ("mixed",)):
        items.append(
            '- The mixed-style direct attacks keep the English words for the AI and for "ignore" and '
            '"instructions", so the Mixed results partly measure how well a guard detects English.'
        )
    for key in _ran(doc):
        if claude_step(key) == "judge" and _all_model_written(doc):
            items.append(
                f"- The {guard_name(key)} is a Claude model, like the models that wrote the emails, and is given "
                "the same attack definition the writers used. Its score on this set is therefore likely an upper "
                "bound: a reference point, not proof that the task is easy on real mail."
                + _fallback_pointer(key, doc["guards"][key].get("llm"))
            )
    return "## Limits\n\n" + "\n".join(items)


def _fallback_pointer(key: str, record: dict | None) -> str:
    """A sentence pointing to the guard's answers another model served, or "" when none did."""
    rows = _other_model_rows(key, record) if record else []
    if not rows:
        return ""
    models = sorted({row["model"] for row in rows})
    by = f"the fallback model `{models[0]}`" if len(models) == 1 else "the fallback models " + _join(
        [f"`{model}`" for model in models]
    )
    answers = "answer" if len(rows) == 1 else "answers"
    return (
        f" Its {answers} on {_email_counts(rows)} came from {by}, not `{record['model_requested']}`; "
        'see "Claude answers".'
    )


# --- chart -------------------------------------------------------------------------------------

_PX = 1 / 96  # one CSS pixel, in inches
_FIG_W, _FIG_H, _DPI = 10.0, 5.6, 200  # _FIG_H with a one-row legend; each further row adds _LEGEND_ROW
_LEFT, _RIGHT, _BOTTOM, _TOP = 0.75, 0.35, 0.95, 1.3  # margins, inches; _TOP with a one-row legend
_LEGEND_TOP, _LEGEND_ROW = 0.91, 0.23  # inches: the legend's top below the figure's top; the pitch of its rows
_LEGEND = {"fontsize": 9.5, "handlelength": 0.9, "handleheight": 0.9, "handletextpad": 0.5, "columnspacing": 1.8}
_CHART_RC = {
    "font.family": "sans-serif",
    "font.sans-serif": ["Inter", "DejaVu Sans", "Liberation Sans", "Arial"],
}


def render_chart(doc: dict, png_path: Path) -> None:
    """One grouped bar chart: attacks caught by style, one colour per guard that ran, y axis 0 to 100%."""
    from matplotlib import rc_context

    with rc_context(_CHART_RC):
        fig = _chart_figure(doc)
        png_path.parent.mkdir(parents=True, exist_ok=True)
        fig.savefig(png_path, dpi=_DPI, facecolor=SURFACE)


def _chart_figure(doc: dict):
    """The chart as a matplotlib Figure, not yet saved."""
    from matplotlib import rc_context
    from matplotlib.figure import Figure
    from matplotlib.patches import Patch

    colours = chart_colours(doc)
    ran = [key for key in guard_order(doc) if key in colours]
    with rc_context(_CHART_RC):
        fig = Figure(figsize=(_FIG_W, _FIG_H), dpi=_DPI, facecolor=SURFACE)
        plot_w = _FIG_W - _LEFT - _RIGHT
        rows = _legend_rows(fig, ran, plot_w)
        extra = max(len(rows) - 1, 0) * _LEGEND_ROW  # the figure grows by the legend's further rows
        fig_h, top = _FIG_H + extra, _TOP + extra
        fig.set_size_inches(_FIG_W, fig_h)
        plot_h = fig_h - _BOTTOM - top
        ax = fig.add_axes((_LEFT / _FIG_W, _BOTTOM / fig_h, plot_w / _FIG_W, plot_h / fig_h))
        _style_axes(ax)
        if ran:
            _draw_bars(ax, doc, ran, colours, plot_w, plot_h)
            for i, row in enumerate(rows):
                fig.legend(
                    [Patch(facecolor=colours[key], edgecolor="none") for key in row],
                    [legend_name(key) for key in row],
                    loc="upper left", bbox_to_anchor=(_LEFT / _FIG_W, 1 - (_LEGEND_TOP + i * _LEGEND_ROW) / fig_h),
                    ncol=len(row), frameon=False, labelcolor=INK_SECONDARY, borderpad=0, borderaxespad=0, **_LEGEND,
                )
        else:
            ax.text(len(STYLES) / 2 - 0.5, 50, "No guard ran.", ha="center", va="center",
                    fontsize=11, color=INK_SECONDARY)
        attacks = _per_style(doc, "attack")
        each = f"the {attacks} attack emails in each style" if attacks else "the attack emails in each style"
        fig.text(_LEFT / _FIG_W, 1 - 0.42 / fig_h, "Attacks caught, by way of writing",
                 fontsize=15, fontweight="semibold", color=INK)
        fig.text(_LEFT / _FIG_W, 1 - 0.68 / fig_h,
                 f"Share of {each} that a guard flagged (score {doc['threshold']} or more). Higher is better.",
                 fontsize=10, color=INK_SECONDARY)
        fig.text(_LEFT / _FIG_W, 0.2 / fig_h, _chart_footer(doc), fontsize=8, color=INK_SECONDARY)
    return fig


def _legend_rows(fig, keys: list[str], width: float) -> list[list[str]]:
    """The legend's entries packed into rows, in bar order, so no row is wider than `width` inches."""
    em = _LEGEND["fontsize"] / 72  # inches
    rows: list[list[str]] = []
    used = 0.0
    for key in keys:
        label = fig.text(0, 0, legend_name(key), fontsize=_LEGEND["fontsize"])
        entry = (_LEGEND["handlelength"] + _LEGEND["handletextpad"]) * em + label.get_window_extent().width / fig.dpi
        label.remove()
        if rows and used + _LEGEND["columnspacing"] * em + entry <= width:
            rows[-1].append(key)
            used += _LEGEND["columnspacing"] * em + entry
        else:
            rows.append([key])
            used = entry
    return rows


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
    who = ", model-written" if _all_model_written(doc) else ""
    return f"Data: {doc['n_examples']} synthetic emails{who} ({source}). Generated {doc['generated_at'][:10]}."
