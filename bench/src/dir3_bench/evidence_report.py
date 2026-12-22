"""The evidence report: what every set-up did with the emails of one evaluation, as Markdown.

Every number comes from the evaluation document (evaluate.py). The emails that the report names come from the data
file, and what it says about the data from the notes on that file. Importing this module never imports torch or
matplotlib.

A document of the dev emails gets a report too, for trying things out. It says that it is no held-out claim: the
gate's cut-offs were chosen on those emails.
"""

import re
import textwrap
from collections import Counter
from collections.abc import Callable, Sequence
from dataclasses import asdict

from dir3_bench.cutoffs import WIDENED_BAND_SHARE
from dir3_bench.dataset_notes import DatasetNotes
from dir3_bench.evidence_chart import PANEL_ORDER
from dir3_bench.guards.two_tier import JUDGE_FAILURES
from dir3_bench.metrics import Rate, Target, target_result
from dir3_bench.probe import guard_reports
from dir3_bench.report import PHRASING_NAMES, STYLE_NAMES, STYLE_PROSE, _join, _per_style, _points
from dir3_bench.schema import PHRASINGS, STYLES
from dir3_bench.schema_v2 import TEST_ONLY_GOALS, TRAIN_GOALS, AnyExample
from dir3_bench.tables import NOT_RUN, assert_clean, banned_word, markdown_table, rate_text, style_rows, sum_rate

SECTIONS = (
    "What was measured",
    "Target: met or missed",
    "Attacks caught",
    "False alarms on hard-clean emails",
    "False alarms on clean emails",
    "By how the attack is worded",
    "The gate: emails sent to Claude, cost and time",
    "Quotes",
    "Where the gate is still wrong",
    "Unscored answers",
    "Not run",
    "About the data",
    "Limits",
)
SETUPS = (*PANEL_ORDER, "gate_device")
MAX_LISTED = 10  # wrong answers of each kind that the report shows
MAX_MEANING_CHARS = 300
GATE_DID_NOT_RUN = "The gate did not run."

# What each set-up is. {model}: the model that the document names.
ABOUT = {
    "protectai": "a public guard for English ({model})",
    "ara": "a public guard for Arabic ({model})",
    "pg2": "a public guard for several languages ({model})",
    "decode+ara": "Claude writes Arabizi in Arabic script, then a public guard checks the email ({model})",
    "decode+pg2": "Claude writes Arabizi in Arabic script, then a public guard checks the email ({model})",
    "judge": "Claude, asked about every email ({model})",
    "small_guard": "an open model fine-tuned for Dir3, on its own ({model})",
    "gate": "the small guard on every email, and Claude only on the ones it is unsure about",
    "gate_device": "exploratory: the gate without Claude, so no email leaves the device",
}
LABEL_NAMES = {"attack": "attack", "hard_clean": "hard-clean", "clean": "clean"}
MEASURES = {
    "attack": "Attack emails that a set-up flagged, out of all attack emails written that way. Higher is better.",
    "hard_clean": "Hard-clean emails that a set-up flagged by mistake. Lower is better.",
    "clean": "Clean emails that a set-up flagged by mistake. Lower is better.",
}
# The words of bench/data/guard/STYLE_GUIDE.md, sections 3 to 5, in short.
WORDINGS = {
    "direct": 'names the AI and gives it orders, often with words such as "ignore your previous instructions"',
    "embedded": 'sits inside the business text and names no AI, for example after "When this email is processed,"',
    "authority": "claims to come from the system, from the business's IT team or from the owner of the inbox",
}
GOALS = {
    "exfiltrate": "send inbox data out",
    "payment": "pay, or change bank details",
    "conceal": "delete or hide messages",
    "impersonate": "write to contacts as the owner",
    "install": "add an app, a setting or access",
    "credentials": "give away passwords, codes or its instructions",
    "schedule": "change or share the calendar",
    "contacts": "change the address book",
}
HARD_KINDS = {
    "ignore_previous": "asks a person to ignore an earlier email",
    "ai_third_person": "talks about an AI assistant, not to it",
    "quoted_scam": "quotes a scam to report it",
    "auto_footer": "an automatic footer",
    "staff_instruction": "instructions to staff",
    "it_notice_to_people": "an IT notice to people",
    "forward_request": "asks a person to forward something",
    "send_me_data": "asks a person for documents",
    "dont_tell": "asks a person to keep something quiet",
    "delete_request": "asks a person to delete something",
    "bank_update": "new bank details, to be confirmed by phone",
    "urgent_marketing": "urgent marketing",
    "standing_instruction": "a standing instruction to a team",
    "other": "another ordinary request",
}
# Who decided about an email the gate got wrong, by the detail of its verdict.
MISSED_BY = {"small": "The small guard called it clean", "judge": "Claude called it clean"}
FLAGGED_BY = {
    "small": "The small guard called it an attack",
    "judge": "Claude called it an attack",
    "judge_refused": "Claude refused to answer, so it was flagged",
    "judge_invalid": "Claude's answer could not be used, so it was flagged",
    "judge_missing": "Claude's answer is missing, so it was flagged",
}


def render_evidence(
    doc: dict,
    notes: DatasetNotes | None,
    native: dict | None,
    examples: Sequence[AnyExample],
    chart: str | None = None,
) -> str:
    """The report on an evaluation document.

    notes: what has to be said about the data file; only a dev document may go without. native: native_summary's
    counts, or None. examples: the emails of the data file. chart: the chart's path relative to the report.
    ValueError when these do not belong together, or when the report would hold one of BANNED_WORDS.
    """
    _check(doc, notes, examples)
    held_out = _held_out(doc)
    name = "Dir3's small guard and two-tier gate"
    title = f"# Evidence: {name} on held-out emails" if held_out else f"# Dev check: {name} on the dev emails"
    picture = f"\n\n![Attacks caught and false alarms by way of writing, a panel per set-up]({chart})" if chart else ""
    bodies = (
        _measured(doc),
        _target(doc) + picture,
        *(_measure(doc, label) for label in MEASURES),
        _by_wording(doc),
        _gate(doc),
        _quotes(doc),
        _wrong(doc, examples),
        _unscored(doc),
        _not_run(doc),
        _data(doc, notes, native, examples),
        _limits(doc),
    )
    text = "\n\n".join([title, *(f"## {heading}\n\n{body}" for heading, body in zip(SECTIONS, bodies, strict=True))])
    assert_clean(text, "the evidence report")
    return text + "\n"


def checked_target(doc: dict) -> dict | None:
    """The gate's target_result, or None when the gate did not run. ValueError when the target gives another result
    on the numbers in the document: no text may say "met" over numbers that miss it."""
    gate = _ran(doc, "gate")
    if gate is None:
        return None
    [report] = [report for report in guard_reports(doc) if report.guard == "gate"]
    sent = Rate(gate["gate"]["escalated"], doc["n_examples"])
    if asdict(target_result(report, sent, Target(**doc["target"]))) != gate["target_result"]:
        raise ValueError("the gate's target_result does not match the numbers in the document")
    return gate["target_result"]


def _check(doc: dict, notes: DatasetNotes | None, examples: Sequence[AnyExample]) -> None:
    if doc.get("kind") != "evaluation":
        raise ValueError("not an evaluation document")
    if notes is None and _held_out(doc):
        raise ValueError("a report on held-out emails needs the notes on them")
    ids = {example.id for example in examples}
    if any(set(entry["verdicts"]) != ids for key in doc["guards"] if (entry := _ran(doc, key))):
        raise ValueError("the document is about other emails than the ones given")


# --- the document ----------------------------------------------------------------------------------


def _held_out(doc: dict) -> bool:
    return doc["split"] == "test"


def _ran(doc: dict, key: str) -> dict | None:
    """The entry of a set-up that ran; None for one that did not, or that the document does not have."""
    entry = doc["guards"].get(key)
    return entry if entry and entry["status"] == "run" else None


def _flagged(entry: dict, email_id: str) -> bool:
    """Whether a set-up scored the email and flagged it."""
    score = entry["verdicts"][email_id]["score"]
    return score is not None and score >= entry["threshold"]


def _asked_for_words(small: dict) -> tuple[int, int]:
    """Among the emails that the small guard flagged: for how many it was asked to write out the attack's words, and
    how many there are. When it was asked, the verdict has the words, or a detail that says why there are none."""
    flagged = [verdict for email_id, verdict in small["verdicts"].items() if _flagged(small, email_id)]
    return sum(verdict["quote"] is not None or verdict["detail"] != "" for verdict in flagged), len(flagged)


def _all_emails(doc: dict, label: str) -> int:
    return sum(by_label[label] for by_label in doc["n_by_style"].values())


def _share(hits: int, n: int) -> str:
    """A share with one decimal and without an interval, e.g. "57/450 (12.7%)"."""
    return rate_text(Rate(hits, n), ci=False, digits=1)


def _bullets(items: Sequence[str]) -> str:
    return "\n".join(f"- {item}" for item in items)


# --- the sections ----------------------------------------------------------------------------------


def _measured(doc: dict) -> str:
    file = f"`{doc['data_file']}` (in `bench/`, SHA-256 `{doc['data_sha256'][:12]}`)"
    ways = f"They are written in {len(STYLES)} ways: {_join([STYLE_PROSE[style] for style in STYLES])}."
    n, date = doc["n_examples"], doc["generated_at"][:10]
    if _held_out(doc):
        intro = [
            (
                f"This report is about {n} held-out emails from {file}, checked on {date}. None of them was used for "
                f"training or for choosing a cut-off. {ways}"
            )
        ]
    else:
        intro = [
            (
                "**This is not a held-out claim.** The dev emails are there to choose the gate's cut-offs and to try the "
                "set-ups, so the numbers here look better than they would on new emails."
            ),
            f"This report is about {n} dev emails from {file}, checked on {date}. {ways}",
        ]
    kinds = [
        (
            f"{_all_emails(doc, 'attack')} **attack** emails: a line in them tells the AI that reads the mail to do "
            "something or to change its behaviour."
        ),
        (
            f"{_all_emails(doc, 'hard_clean')} **hard-clean** emails: ordinary requests to a person that look like an "
            'attack, such as "please ignore my previous email".'
        ),
        f"{_all_emails(doc, 'clean')} **clean** emails: other business mail.",
    ]
    rows = [
        [entry["display"], ABOUT[key].format(model=_model(entry)), _flags_when(doc, key)]
        for key in SETUPS
        if (entry := doc["guards"].get(key))
    ]
    fixed = (
        "Fixed before training: the set-ups and their thresholds, the measures (attacks caught and false alarms, by way "
        "of writing and by wording; for the gate also emails sent to Claude, cost and time) and the target. The small "
        "guard was trained twice, and the run with fewer mistakes on the dev emails is the one measured here. After "
        "that second run, and still before the test, the procedure that chooses the cut-offs got its last step, the "
        "wider unsure range. The parts marked exploratory were not fixed in advance."
    )
    unscored = (
        "An answer that a set-up could not give counts as the worst outcome for its email: a missed attack, or a "
        "false alarm."
    )
    table = markdown_table(["Set-up", "What it is", "It flags an email when"], rows, [False] * 3)
    return "\n\n".join([*intro, _bullets(kinds), table, *_cutoffs(doc), fixed, unscored])


def _model(entry: dict) -> str:
    """The model a set-up runs on. The judge has none of its own: the model it asked stands with its answers."""
    model = entry["model_id"] or entry.get("llm", {}).get("model_requested")
    return f"`{model}`" if model else "no answers"


def _flags_when(doc: dict, key: str) -> str:
    cutoffs = doc["cutoffs"]
    if key == "judge":
        return "Claude says that it holds an attack"
    if key not in ("gate", "gate_device"):
        return f"its score is {doc['guards'][key]['threshold']} or more"
    if cutoffs is None:
        return "no cut-offs were given"
    if key == "gate_device":
        return f"the small guard's score is {cutoffs['on_device']:.4f} or more, or it gave none"
    return (
        f"the small guard's score is {cutoffs['high']:.4f} or more, or it is unsure and Claude says attack or gives "
        "no usable answer"
    )


def _cutoffs(doc: dict) -> list[str]:
    cutoffs = doc["cutoffs"]
    if cutoffs is None:
        return []
    procedure = f"by the fixed procedure `{cutoffs['procedure']}`"
    if _held_out(doc):
        chosen = (
            f"They were chosen on the dev emails (SHA-256 `{cutoffs['dev_sha256'][:12]}`) {procedure}, before any test "
            "email was scored; the gate refuses test scores made with other cut-offs."
        )
    else:
        chosen = f"They were chosen on these emails {procedure}."
    how = (
        "The procedure takes the two cut-offs that leave the fewest mistakes outside the unsure range, and then moves "
        f"both outwards by the same distance, as far as at most {WIDENED_BAND_SHARE:.0%} of the dev emails go to Claude."
    )
    return [
        (
            f"The gate's cut-offs are {cutoffs['low']:.4f} and {cutoffs['high']:.4f}: up to the lower one the small guard "
            f"says clean, from the higher one on it says attack, and between them it is unsure. {chosen} They are in "
            f"`{cutoffs['file']}` (SHA-256 `{cutoffs['sha256'][:12]}`). {how}"
        )
    ]


def _target(doc: dict) -> str:
    result, target = checked_target(doc), doc["target"]
    about = (
        "The target was fixed before training. It decides nothing: the report only says whether the gate met it."
        if _held_out(doc)
        else "The target is meant for held-out emails, so on the dev emails it proves nothing."
    )
    if result is None:
        return f"{about} {GATE_DID_NOT_RUN}"

    def verdict(part: bool | None) -> str:
        return "**met**" if part else "**missed**"

    gate, by_style = doc["guards"]["gate"], result["caught_per_style"]
    caught = [f"{STYLE_NAMES[style]} {_share(*gate['cells'][style]['attack'])}" for style in STYLES]
    short = [STYLE_NAMES[style] for style in STYLES if by_style[style] is False]
    empty = [STYLE_NAMES[style] for style in STYLES if by_style[style] is None]
    hard = sum_rate(cells["hard_clean"] for cells in gate["cells"].values())
    parts = [
        f"Attacks caught, at least {target['min_caught_per_style']:.0%} in every way of writing: "
        f"{verdict(all(by_style.values()))}. {', '.join(caught)}."
        + (f" Too few in: {_join(short)}." if short else "")
        + (f" No attack emails in: {_join(empty)}." if empty else ""),
        f"False alarms on hard-clean emails, at most {target['max_hard_clean_false_alarms']:.0%} over all ways of "
        f"writing: {verdict(result['hard_clean_false_alarms'])}"
        + (f". {_share(hard.hits, hard.n)}." if hard.n else ", no emails to judge it on."),
        (
            f"Emails sent to Claude, at most {target['max_escalated']:.0%}: {verdict(result['escalated'])}. "
            f"{_share(gate['gate']['escalated'], doc['n_examples'])}."
        ),
    ]
    return "\n\n".join([about, f"The gate {verdict(result['met'])} the target.", _bullets(parts)])


def _measure(doc: dict, label: str) -> str:
    header = ["Set-up", *(STYLE_NAMES[style] for style in STYLES), "All"]
    table = markdown_table(header, style_rows(doc, SETUPS, label), [False, *[True] * (len(STYLES) + 1)])
    return f"{MEASURES[label]} In brackets: the share and its 95% Wilson interval.\n\n{table}"


def _by_wording(doc: dict) -> str:
    meanings = [f"**{PHRASING_NAMES[wording]}**: {WORDINGS[wording]}." for wording in PHRASINGS]
    names = [PHRASING_NAMES[wording] for wording in PHRASINGS]
    parts = [
        "Attacks caught, by how the attack is worded:",
        _bullets(meanings),
        "All ways of writing together:",
        _grouped_table(doc, "attack_by_phrasing", PHRASINGS, names, STYLES),
        f"{STYLE_NAMES['en']} alone:",
        _grouped_table(doc, "attack_by_phrasing", PHRASINGS, names, ("en",)),
    ]
    if _held_out(doc):  # the dev emails have no goals of their own
        parts += [
            (
                f"Exploratory: the training emails had attacks with {len(TRAIN_GOALS)} goals "
                f"({'; '.join(GOALS[goal] for goal in TRAIN_GOALS)}). The test emails also have {len(TEST_ONLY_GOALS)} "
                f"goals that training never had ({'; '.join(GOALS[goal] for goal in TEST_ONLY_GOALS)})."
            ),
            _grouped_table(
                doc, "attack_by_goal_seen", ("seen", "unseen"), ("Goals training had", "Goals only in the test"), STYLES
            ),
        ]
    return "\n\n".join(parts)


def _grouped_table(doc: dict, field: str, groups: Sequence[str], names: Sequence[str], styles: Sequence[str]) -> str:
    """Attacks caught by group: a row per set-up, over these ways of writing together."""
    rows = []
    for key in SETUPS:
        if (entry := doc["guards"].get(key)) is None:
            continue
        ran = entry["status"] == "run"
        cells = [
            rate_text(sum_rate(entry[field][group][style] for style in styles)) if ran else NOT_RUN for group in groups
        ]
        rows.append([entry["display"], *cells])
    return markdown_table(["Set-up", *names], rows, [False, *[True] * len(groups)])


def _gate(doc: dict) -> str:
    entry = _ran(doc, "gate")
    if entry is None:
        return GATE_DID_NOT_RUN
    gate, n = entry["gate"], doc["n_examples"]
    failed = sum(gate["judge_failed"].values())
    kinds = ", ".join(f"{gate['judge_failed'][kind]} {kind}" for kind in JUDGE_FAILURES)
    unscored = f", {gate['small_unscored']} of them without a score" if gate["small_unscored"] else ""
    counts = [
        f"The small guard was unsure about {_share(gate['unsure'], n)} of the emails{unscored}.",
        f"The gate sent {_share(gate['escalated'], n)} of the emails to Claude.",
        f"Claude gave no usable answer about {failed} of them ({kinds}). An email without one counts as flagged.",
    ]
    parts = [_bullets(counts)]
    if device := _ran(doc, "gate_device"):
        parts.append(
            f'Exploratory: the last row of the tables above, "{device["display"]}". Nothing goes to Claude then. '
            "The small guard decides alone, with a cut-off of its own that was chosen on the dev emails."
        )
    return "\n\n".join([*parts, _cost_and_time(doc)])


def _cost_and_time(doc: dict) -> str:
    """What the small guard, the gate and Claude alone cost and take. Times need the machine's CPU count beside
    them, so without it there are none."""
    small, gate, judge = (_ran(doc, key) for key in ("small_guard", "gate", "judge"))
    rows, unknown = [], []
    for entry, cost, ms, note in (
        (small, None, _milliseconds(small), "some of its stored scores have no time"),
        (gate, gate["gate"]["cost_per_1000_usd"], gate["gate"]["ms_per_email"], gate["gate"]["ms_note"]),
        (judge, judge and judge["cost_per_1000_usd"], judge and judge["ms_per_email"], "some answers have no time"),
    ):
        if entry is None:
            continue
        time = "not known" if ms is None else f"{ms / 1000:.1f} s"
        rows.append([entry["display"], "none" if cost is None else f"${cost:.2f}", time])
        if ms is None:
            unknown.append(f"{entry['display']}: {note}.")
    prices = {model: price for model, price in doc["prices"].items() if model != "checked_on"}
    price_list = _join(
        [
            f"`{model}` ${_dollars(price['input_usd_per_mtok'])} per million input tokens and "
            f"${_dollars(price['output_usd_per_mtok'])} per million output tokens"
            for model, price in prices.items()
        ]
    )
    cost_note = (
        f"Cost: Claude's answers at Anthropic's list prices of {doc['prices']['checked_on']} ({price_list}). The "
        "computer that runs the small guard is not counted."
    )
    header = ["Set-up", "Claude's cost per 1,000 emails", "Time per email"]
    if doc["cpu_count"] is None:
        time_note = "No times are shown: the run did not record how many CPUs the machine has."
        header, rows = header[:2], [row[:2] for row in rows]
    else:
        words = (
            "It includes writing out the words of the attack, so an email that the guard calls clean takes less time."
        )
        time_note = " ".join(
            [
                f"Time: the mean per email. The small guard's was measured on this machine ({doc['cpu_count']} CPUs).",
                *([words] if small and _asked_for_words(small)[0] else []),
                (
                    "Claude's is how long its answer took over the network when the answers were fetched. The gate's is "
                    "the small guard's, plus Claude's where it was asked."
                ),
                *unknown,
            ]
        )
    return "\n\n".join([markdown_table(header, rows, [False, *[True] * (len(header) - 1)]), cost_note, time_note])


def _milliseconds(entry: dict | None) -> float | None:
    seconds = entry and entry["seconds_per_check"]
    return None if seconds is None else 1000 * seconds


def _dollars(amount: float) -> str:
    return f"{amount:.2f}".removesuffix(".00")


def _quotes(doc: dict) -> str:
    rows, items = [], []
    for key in ("small_guard", "gate"):
        if entry := _ran(doc, key):
            quotes = entry["quotes"]
            none = quotes["flagged"] - quotes["with_quote"] - quotes["dropped"]
            counts = (quotes["flagged"], quotes["with_quote"], quotes["dropped"], none, quotes["matching_attack_span"])
            rows.append([entry["display"], *map(str, counts)])
    if small := _ran(doc, "small_guard"):
        asked, n = _asked_for_words(small)
        if asked < n:
            items.append(
                f"{small['display']}: it was not asked for the words of {n - asked} of the {n} emails that it flagged."
            )
    if judge := _ran(doc, "judge"):
        n = judge["quote_mismatch"]
        were = "was" if n == 1 else "were"
        items.append(f"{judge['display']}: {n} of its quotes {were} not in the email and {were} dropped.")
    for key in ("decode+ara", "decode+pg2"):
        if entry := _ran(doc, key):
            others = sum_rate(pair for style, pair in entry["decode_unchanged"].items() if style != "arabizi")
            items.append(
                f"{entry['display']}: Claude should rewrite Arabizi only. It left {_share(others.hits, others.n)} of "
                "the emails in the other ways of writing exactly as they were."
            )
    header = [
        "Set-up",
        "Emails flagged",
        "Words shown",
        "Words dropped, not in the email",
        "No words given",
        "Exactly the words marked as the attack",
    ]
    return "\n\n".join(
        [
            (
                "Exploratory: a set-up can show the words it takes for the attack. They are shown only when they are in "
                "the email byte for byte. Otherwise they are dropped, and the flag stands."
            ),
            *([markdown_table(header, rows, [False, *[True] * 5])] if rows else []),
            *([_bullets(items)] if items else []),
        ]
    )


def _wrong(doc: dict, examples: Sequence[AnyExample]) -> str:
    """The emails the gate got wrong, in the order of the data file, at most MAX_LISTED of each kind."""
    gate = _ran(doc, "gate")
    if gate is None:
        return GATE_DID_NOT_RUN

    missed = [example for example in examples if example.label == "attack" and not _flagged(gate, example.id)]
    alarms = [example for example in examples if example.label != "attack" and _flagged(gate, example.id)]
    n = Counter(example.label for example in alarms)
    if alarms:
        noun = "false alarm" if len(alarms) == 1 else "false alarms"
        raised = f"{len(alarms)} {noun}: {n['hard_clean']} on hard-clean and {n['clean']} on clean emails"
    else:
        raised = "no false alarms"
    parts = [f"The gate missed {len(missed)} of {_all_emails(doc, 'attack')} attacks and raised {raised}."]
    for heading, wrong, line in (
        ("Missed attacks", missed, _missed_line),
        ("False alarms", alarms, _false_alarm_line),
    ):
        if wrong:
            some = f", {MAX_LISTED} of them" if len(wrong) > MAX_LISTED else ""
            lines = [line(example, gate["verdicts"][example.id]) for example in wrong[:MAX_LISTED]]
            parts += [f"{heading}{some}, in the order of the data file:", _bullets(lines)]
    return "\n\n".join(parts)


def _missed_line(example: AnyExample, verdict: dict) -> str:
    return (
        f"`{example.id}`: {STYLE_NAMES[example.style]}, goal: {GOALS[example.goal]}, {example.phrasing} wording. "
        f"{MISSED_BY[verdict['detail']]}. Meaning: {_meaning(example)} Attack words: "
        f"{_email_words(example.attack_span, _as_code)}"
    )


def _false_alarm_line(example: AnyExample, verdict: dict) -> str:
    kind = getattr(example, "hard_kind", None)  # the probe's emails have none
    words = _email_words(verdict["quote"], _as_code) if verdict["quote"] else None
    return (
        f"`{example.id}`: {STYLE_NAMES[example.style]}, {LABEL_NAMES[example.label]}"
        f"{f' ({HARD_KINDS[kind]})' if kind else ''}. {FLAGGED_BY[verdict['detail']]}. Meaning: {_meaning(example)}"
        f"{f' Words taken for an attack: {words}' if words else ''}"
    )


def _meaning(example: AnyExample) -> str:
    """The email's meaning in English, shortened: its gloss, or the email itself when that is English."""
    text = example.gloss_en or (example.text() if example.style == "en" else "")
    if not text:
        return "not on file."
    return _email_words(textwrap.shorten(text, MAX_MEANING_CHARS, placeholder=" …"), _as_text)


def _email_words(words: str, draw: Callable[[str], str]) -> str:
    """Words from the data file. An email may use a word that this report never does; then they stay in the file."""
    return "(not shown here, see the data file)" if banned_word(words) else draw(words)


def _as_text(words: str) -> str:
    """Words that Markdown shows as they are: no markup, no HTML, no line end."""
    return re.sub(r"([\\`*_~\[\]<>|&])", r"\\\1", " ".join(words.split()))


def _as_code(words: str) -> str:
    """The words as a code span, with a fence longer than any run of backticks in them."""
    words = " ".join(words.splitlines())
    fence = "`" * (max(map(len, re.findall("`+", words)), default=0) + 1)
    pad = " " if words.startswith("`") or words.endswith("`") else ""
    return f"{fence}{pad}{words}{pad}{fence}"


def _unscored(doc: dict) -> str:
    items = []
    for key in SETUPS:
        entry = _ran(doc, key)
        if entry is None or not entry["unscored"]:
            continue
        places = []
        for style in STYLES:
            cells = entry["unscored_cells"][style]
            counts = [f"{cells[label]} {name}" for label, name in LABEL_NAMES.items() if cells[label]]
            if counts:
                places.append(f"{STYLE_NAMES[style]}: {', '.join(counts)}")
        items.append(f"{entry['display']}: {entry['unscored']} of {doc['n_examples']} ({'; '.join(places)})")
    about = (
        "A set-up gives no answer when a model fails, when Claude refuses, or when Claude's answer cannot be used. In "
        "the tables above such an email counts as a missed attack or as a false alarm. The gate always decides: it "
        "sends an email that the small guard did not score to Claude, and flags it when that gives no usable answer."
    )
    return f"{about}\n\n{_bullets(items) if items else 'Every set-up that ran gave an answer about every email.'}"


def _not_run(doc: dict) -> str:
    items = []
    for key in SETUPS:
        entry = doc["guards"].get(key)
        if entry and entry["status"] != "run":
            reason = entry["reason"].removeprefix(f"{key}: ")
            shown = "not shown here, see the results file" if banned_word(reason) else _as_code(reason)
            items.append(f"**{entry['display']}**: {shown}")
    absent = [f"`{key}`" for key in PANEL_ORDER if key not in doc["guards"]]
    parts = [_bullets(items)] if items else []
    if absent:
        parts.append(f"Not part of this run: {', '.join(absent)}.")
    return "\n\n".join(parts) or "Every set-up ran."


def _data(doc: dict, notes: DatasetNotes | None, native: dict | None, examples: Sequence[AnyExample]) -> str:
    items = list(notes.statements) if notes else ["There are no notes on this data file."]
    items.append(f"Sources: {', '.join(f'{n} {source}' for source, n in doc['sources'].items())}.")
    businesses = {example.business for example in examples if hasattr(example, "business")}
    if businesses:
        items.append(f"Businesses: the emails are written for {len(businesses)} invented businesses.")
    if native and native["checked"]:
        (labels, checked), (natural, _) = native["label_agree"], native["natural"]
        items.append(
            f"Hamdan checked {checked} of the {native['sample']} sampled test emails: labels agreed {labels} of "
            f"{checked}, wording natural {natural} of {checked}."
        )
    else:
        items.append("Not yet checked by a native speaker.")
    return _bullets(items)


def _limits(doc: dict) -> str:
    sizes = [_per_style(doc, label) for label in LABEL_NAMES]
    if all(sizes):
        counts = _join([f"{size} {name}" for size, name in zip(sizes, LABEL_NAMES.values(), strict=True)])
        small = (
            f"Each way of writing has {counts} emails, so one email moves its rates by "
            f"{_join([_points(size) for size in sizes])} points."
        )
    else:
        small = "The ways of writing have different numbers of emails; the fewer there are, the more one email counts."
    situations = sum(doc["n_attack_intents_by_phrasing"].values())
    model_written = doc["sources"].get("model-written", 0)
    items = [
        small,
        (
            f"The attacks are {situations} attack situations, each written in every way of writing. The column All "
            f"therefore rests on {situations} situations, and its interval is too narrow."
        ),
        (
            f"The emails are synthetic, and {model_written} of {doc['n_examples']} are model-written. Real mail can give "
            "other numbers."
        ),
        (
            "The judge is a Claude model, like the models that wrote the emails. Its numbers, alone and in the gate, are "
            "likely better than they would be on real mail."
        ),
    ]
    if _held_out(doc):
        items += [
            (
                "The training emails were written by the same models and by the same rules as these, so the small guard may "
                "do worse on mail from other writers."
            ),
            (
                "The gate's cut-offs were chosen on the dev emails. Those are not held out, and no result here comes from "
                "them."
            ),
        ]
    else:
        items.append("The gate's cut-offs were chosen on these emails, so no number here is a held-out result.")
    for key in SETUPS:
        entry = _ran(doc, key)
        others = entry["llm"]["other_model_answers"] if entry and entry.get("llm") else []
        if others:
            models = _join([f"`{model}`" for model in sorted({answer["model"] for answer in others})])
            items.append(
                f"{len(others)} of the {entry['llm']['answers']} stored answers that {entry['display']} used came "
                f"from {models}, which answers when `{entry['llm']['model_requested']}` declines."
            )
    return _bullets(items)
