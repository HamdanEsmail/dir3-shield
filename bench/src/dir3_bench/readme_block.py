"""The README's results block: Dir3 beside the guards that anyone can get, on the held-out emails, between two markers.

The numbers come from the evaluation document, so nobody types them. `readme-block --check` finds a README that no
longer agrees with the committed results.
"""

from dir3_bench.evidence_report import checked_target
from dir3_bench.metrics import Rate
from dir3_bench.report import STYLE_NAMES
from dir3_bench.schema import STYLES
from dir3_bench.tables import assert_clean, cell_rate, markdown_table, rate_text

START, END = "<!-- dir3:results:start -->", "<!-- dir3:results:end -->"
PUBLIC_GUARDS = ("protectai", "ara", "pg2")
WITHOUT_ATTACK = ("hard_clean", "clean")
NO_NUMBER = "not run"


def readme_block(doc: dict, report_link: str) -> str:
    """The text between the markers. ValueError for a document about other emails than the held-out ones, or one
    without the gate."""
    if doc["split"] != "test":
        raise ValueError(f"the README shows results on held-out emails, and these are {doc['split']} emails")
    result = checked_target(doc)
    if result is None:
        raise ValueError("the gate did not run")

    n = {label: sum(cells[label] for cells in doc["n_by_style"].values()) for label in ("attack", *WITHOUT_ATTACK)}
    about = (
        f"Every guard read the same {doc['n_examples']} emails, which had no part in training or tuning: {n['attack']} "
        f"attacks, {n['hard_clean']} ordinary requests that look like an attack, and {n['clean']} other business "
        "emails. "
        "All of them are synthetic. The columns by way of writing show the share of attacks caught."
    )
    header = ["", *(STYLE_NAMES[style] for style in STYLES), "All attacks", "False alarms", "Claude, per 1,000 emails"]
    table = markdown_table(header, _rows(doc), [False, *[True] * (len(header) - 1)])
    text = "\n\n".join(
        [
            about,
            table,
            *_beside_claude(doc),
            " ".join([_target_sentence(doc["target"], result, doc), *_without_answer(doc)]),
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
    model = f" (`{judge['llm']['model_requested']}`)" if _ran(doc, "judge") else ""
    cost = judge and judge.get("cost_per_1000_usd")
    rows.append([f"Claude alone{model}, asked about every email", *_cells(judge, cost)])
    for key in public:
        entry = doc["guards"].get(key)
        rows.append([entry["display"] if entry else f"`{key}`", *_cells(entry, 0.0)])
    return rows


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
    raised = f"{alarms or 'no'} false {'alarm' if alarms == 1 else 'alarms'} where Claude raised {of_claude or 'none'}"
    costs = gate["gate"]["cost_per_1000_usd"], judge["cost_per_1000_usd"]
    bill = (
        ""
        if None in costs or not costs[1]
        else f", which brings its bill down to {costs[0] / costs[1]:.0%}. The computer for the small guard comes on top"
    )
    kept = n - gate["gate"]["escalated"]
    return [
        f"Dir3 caught {caught} Claude alone, and raised {raised}. Claude never saw {kept} of the {n} emails{bill}."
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
    others = sum(_ran(doc, key) for key in doc["guards"] if key not in ("gate", "judge", *PUBLIC_GUARDS))
    more = f"{others} more set-ups, " if others else ""
    return f"The [evidence report]({report_link}) has every table with its intervals, {more}{listed}and the limits."


def _ran(doc: dict, key: str) -> bool:
    return doc["guards"].get(key, {}).get("status") == "run"


def replace_block(readme: str, block: str) -> str:
    """The README with this text between its two markers and everything else as it was. ValueError unless each marker
    is there once, START before END."""
    if readme.count(START) != 1 or readme.count(END) != 1 or readme.index(START) > readme.index(END):
        raise ValueError(f"the README needs one start marker {START} and after it one end marker {END}")
    before, after = readme[: readme.index(START)], readme[readme.index(END) + len(END) :]
    return f"{before}{START}\n{block}\n{END}{after}"
