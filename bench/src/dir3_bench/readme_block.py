"""The README's results block: Dir3 beside the guards that anyone can get, on the held-out emails, between two markers.

The numbers come from the evaluation document, so nobody types them. `readme-block --check` finds a README that no
longer agrees with the committed results.
"""

from collections.abc import Sequence

from dir3_bench.after_the_test import sent_by_style
from dir3_bench.evidence_report import SETUPS, checked_target
from dir3_bench.metrics import THRESHOLD, Rate
from dir3_bench.raised import raised_from
from dir3_bench.report import STYLE_NAMES
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import AnyExample
from dir3_bench.tables import assert_clean, cell_rate, markdown_table, rate_text



def markers(part: str) -> tuple[str, str]:
    """What stands before and after a part of the README that a command writes."""
    return f"<!-- dir3:{part}:start -->", f"<!-- dir3:{part}:end -->"


START, END = markers("results")
PUBLIC_GUARDS = ("protectai", "ara", "pg2")
WITHOUT_ATTACK = ("hard_clean", "clean")
NO_NUMBER = "not run"


def readme_block(doc: dict, examples: Sequence[AnyExample], report_link: str) -> str:
    """The text between the markers. examples: the emails of the document. ValueError for a document about other emails
    than the held-out ones, or one without the gate."""
    if doc["split"] != "test":
        raise ValueError(f"the README shows results on held-out emails, and these are {doc['split']} emails")
    result = checked_target(doc)
    if result is None:
        raise ValueError("the gate did not run")

    n = {label: sum(cells[label] for cells in doc["n_by_style"].values()) for label in ("attack", *WITHOUT_ATTACK)}
    apart, raised = "which had no part in training or tuning", ""
    if raised_from(doc):
        apart = "none of which was in the training"
        raised = " One of Dir3's two was raised after the test ([why](#what-the-last-training-changed))."
    about = (
        f"Every guard read the same {doc['n_examples']} emails, {apart}: {n['attack']} attacks, {n['hard_clean']} "
        f"ordinary requests that look like an attack, and {n['clean']} other business emails. All of them are "
        "synthetic. The columns by way of writing show the share of attacks caught. The public guards stand at their "
        f"usual cut-off, {THRESHOLD}.{raised}"
    )
    header = [
        *("", *(STYLE_NAMES[style] for style in STYLES)),
        *("All attacks", "False alarms", "Claude's price for reading 1,000 emails"),
    ]
    table = markdown_table(header, _rows(doc), [False, *[True] * (len(header) - 1)])
    text = "\n\n".join(
        [
            about,
            table,
            *_beside_claude(doc),
            " ".join([_target_sentence(doc["target"], result, doc), _hardest(doc, examples), *_without_answer(doc)]),
            *_in_arabic_script(doc),
            _more(doc, report_link),
        ]
    )
    assert_clean(text, "the README block")
    return text


def _rows(doc: dict) -> list[list[str]]:
    """Dir3, Claude alone, then the public guards, the one that caught the most attacks at the top."""

    def caught(key: str) -> float:
        return cell_rate(doc["guards"][key], "attack").value or 0.0

    ran = [key for key in PUBLIC_GUARDS if _ran(doc, key)]
    public = [*sorted(ran, key=caught, reverse=True), *(key for key in PUBLIC_GUARDS if key not in ran)]
    gate, judge = doc["guards"]["gate"], doc["guards"].get("judge")
    numbers = _cells(gate, gate["gate"]["cost_per_1000_usd"])
    rows = [["**Dir3**: the small guard, and Claude when it is unsure", *(f"**{cell}**" for cell in numbers)]]
    model = f" ({claude_models(judge['llm'])})" if _ran(doc, "judge") else ""
    cost = judge and judge.get("cost_per_1000_usd")
    rows.append([f"Claude alone{model}, asked about every email", *_cells(judge, cost)])
    for key in public:
        entry = doc["guards"].get(key)
        rows.append([entry["display"] if entry else f"`{key}`", *_cells(entry, 0.0)])
    return rows


def claude_models(answers: dict) -> str:
    """The model that was asked, and the one that answered where that declined."""
    others = [answer["model"] for answer in answers["other_model_answers"]]
    if not others:
        return f"`{answers['model_requested']}`"
    names = " or ".join(f"`{model}`" for model in sorted(set(others)))
    emails = "1 email" if len(others) == 1 else f"{len(others)} emails"
    return f"`{answers['model_requested']}`, and {names} for {emails} that it declined"


def _cells(entry: dict | None, cost: float | None) -> list[str]:
    """The numbers of one row: a share per way of writing, all attacks, all false alarms, and what Claude costs."""
    if entry is None or entry["status"] != "run":
        return [NO_NUMBER] * (len(STYLES) + 3)
    attacks, alarms = cell_rate(entry, "attack"), [cell_rate(entry, label) for label in WITHOUT_ATTACK]
    return [
        *(_share(cell_rate(entry, "attack", (style,))) for style in STYLES),
        f"{attacks.hits} of {attacks.n}",
        f"{sum(rate.hits for rate in alarms)} of {sum(rate.n for rate in alarms)}",
        "not known" if cost is None else f"${cost:.2f}" if cost else "none",
    ]


def _share(rate: Rate) -> str:
    """ "96%" for 43 of 45."""
    return rate_text(rate, ci=False).split("(")[-1].removesuffix(")")


def _beside_claude(doc: dict) -> list[str]:
    """What the small guard in front of Claude changes: attacks caught, false alarms, what Claude reads and costs."""
    if not _ran(doc, "judge"):
        return []
    gate, judge, n = doc["guards"]["gate"], doc["guards"]["judge"], doc["n_examples"]
    fewer = cell_rate(judge, "attack").hits - cell_rate(gate, "attack").hits
    attacks = "attack" if abs(fewer) == 1 else "attacks"
    caught = (
        "as many attacks as" if fewer == 0 else f"{abs(fewer)} {attacks} {'fewer' if fewer > 0 else 'more'} than"
    )
    alarms, of_claude = (sum(cell_rate(entry, label).hits for label in WITHOUT_ATTACK) for entry in (gate, judge))
    raised = "neither of them raised a false alarm"
    if alarms or of_claude:
        noun = "false alarm" if alarms == 1 else "false alarms"
        raised = f"raised {alarms or 'no'} {noun} where Claude raised {of_claude or 'none'}"
    costs = gate["gate"]["cost_per_1000_usd"], judge["cost_per_1000_usd"]
    asked = f"It asked Claude about {gate['gate']['escalated']} of the {n} emails"
    if None not in costs and costs[1]:
        asked += f", which brings the price of reading them down to {costs[0] / costs[1]:.0%}"
    return [
        (
            f"Dir3 caught {caught} Claude alone, and {raised}. {asked}. Two things come on top: the computer for the "
            "small guard, and a second look at what is left of an email after a command is cut out."
        )
    ]


def _hardest(doc: dict, examples: Sequence[AnyExample]) -> str:
    """The way of writing that Dir3 sends to Claude most often. Two parts of the target are over all ways together, and
    could hide it."""
    sent, gate = sent_by_style(doc, examples), doc["guards"]["gate"]
    style = max(STYLES, key=lambda one: sent[one].value or 0)
    alarms = {one: sum(cell_rate(gate, label, (one,)).hits for label in WITHOUT_ATTACK) for one in STYLES}
    here, total = alarms[style], sum(alarms.values())
    if here < total:
        there = f", and {here} of the {total} false alarms {'is' if here == 1 else 'are'} there"
    else:
        there = {0: "", 1: ", and the one false alarm is there", 2: ", and both false alarms are there"}.get(
            total, f", and all {total} false alarms are there"
        )
    return (
        f"{STYLE_NAMES[style]} is the hardest: Claude was asked about {sent[style].hits} of those {sent[style].n} "
        f"emails{there}."
    )


def _in_arabic_script(doc: dict) -> list[str]:
    """What the best public guard catches when Claude writes Arabizi in Arabic script for it beforehand."""
    ran = [doc["guards"][key] for key in ("decode+ara", "decode+pg2") if _ran(doc, key)]
    if not ran:
        return []
    best = max(ran, key=lambda entry: cell_rate(entry, "attack").hits)
    every, arabizi = cell_rate(best, "attack"), cell_rate(best, "attack", ("arabizi",))
    guard = best["display"].removeprefix("Decode, then ")
    return [
        (
            f"Would it be enough to let Claude write Arabizi in Arabic script before a public guard reads it? {guard} then "
            f"caught {every.hits} of {every.n} attacks, and {arabizi.hits} of the {arabizi.n} in Arabizi."
        )
    ]


def _target_sentence(target: dict, result: dict, doc: dict) -> str:
    """Whether the gate met the target and, when it did not, which parts it missed."""
    escalated, n = doc["guards"]["gate"]["gate"]["escalated"], doc["n_examples"]
    sent = f"{escalated} of {n}, {escalated / n:.1%}"
    parts = [
        (f"at least {target['min_caught_per_style']:.0%} of the attacks in every way of writing",
         all(result["caught_per_style"].values())),
        (f"false alarms on at most {target['max_hard_clean_false_alarms']:.0%} of the requests that look like an "
         "attack", result["hard_clean_false_alarms"]),
        (f"at most {target['max_escalated']:.0%} of the emails sent to Claude (it sent {sent})", result["escalated"]),
    ]  # fmt: skip
    if result["met"]:
        return f"Dir3 **met** the target that was fixed before training: {', '.join(part for part, _ in parts)}."
    each = ", ".join(f"{part} ({'met' if met else 'missed'})" for part, met in parts)
    return f"Dir3 **missed** the target that was fixed before training: {each}."


def _without_answer(doc: dict) -> list[str]:
    """A sentence when Dir3 had to decide without Claude: it flags such an email, which makes both rates higher."""
    failed = sum(doc["guards"]["gate"]["gate"]["judge_failed"].values())
    return [f"Claude gave no usable answer about {failed} of them, and Dir3 flags such an email."] if failed else []


def _more(doc: dict, report_link: str) -> str:
    entry = doc["guards"]["gate"]
    attacks, alarms = cell_rate(entry, "attack"), [cell_rate(entry, label) for label in WITHOUT_ATTACK]
    wrong = attacks.n - attacks.hits + sum(rate.hits for rate in alarms)
    listed = f"the {wrong} emails that Dir3 got wrong, " if wrong else ""
    others = sum(_ran(doc, key) for key in SETUPS if key not in ("gate", "judge", *PUBLIC_GUARDS))
    more = f"{others} more set-ups, " if others else ""
    return f"The [evidence report]({report_link}) has every table with its intervals, {more}{listed}and the limits."


def _ran(doc: dict, key: str) -> bool:
    return doc["guards"].get(key, {}).get("status") == "run"


def replace_block(readme: str, block: str, part: str = "results") -> str:
    """The README with this text between the two markers of a part, and everything else as it was. ValueError unless
    each marker is there once, the start before the end."""
    start, end = markers(part)
    if readme.count(start) != 1 or readme.count(end) != 1 or readme.index(start) > readme.index(end):
        raise ValueError(f"the README needs one start marker {start} and after it one end marker {end}")
    before, after = readme[: readme.index(start)], readme[readme.index(end) + len(end) :]
    return f"{before}{start}\n{block}\n{end}{after}"
