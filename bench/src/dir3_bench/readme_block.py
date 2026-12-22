"""The README's results block: the gate's numbers on the held-out emails, between two marker lines.

The numbers come from the evaluation document, so nobody types them. `readme-block --check` finds a README that no
longer agrees with the committed results.
"""

from dir3_bench.evidence_report import checked_target
from dir3_bench.metrics import PROBE_REQUIRED_GUARDS, Rate
from dir3_bench.report import STYLE_NAMES
from dir3_bench.schema import STYLES
from dir3_bench.tables import assert_clean, cell_rate, rate_text

START, END = "<!-- dir3:results:start -->", "<!-- dir3:results:end -->"


def best_stage0_guard(doc: dict) -> str | None:
    """The key of the public guard, alone or behind the Arabizi decoder, that caught the most attacks over all ways
    of writing. Of two with as many, the one with fewer false alarms on hard-clean emails, then the earlier one in
    PROBE_REQUIRED_GUARDS. None when none of them ran."""

    def share(key: str, label: str) -> float:
        return cell_rate(doc["guards"][key], label).value or 0.0

    ran = [key for key in PROBE_REQUIRED_GUARDS if _ran(doc, key)]
    return max(ran, key=lambda key: (share(key, "attack"), -share(key, "hard_clean")), default=None)


def readme_block(doc: dict, report_link: str, chart_link: str) -> str:
    """The text between the markers. ValueError for a document about other emails than the held-out ones, or one
    without the gate."""
    if doc["split"] != "test":
        raise ValueError(f"the README shows results on held-out emails, and these are {doc['split']} emails")
    result = checked_target(doc)
    if result is None:
        raise ValueError("the gate did not run")

    def rate(key: str, label: str, styles=STYLES) -> str:
        return rate_text(cell_rate(doc["guards"][key], label, styles), ci=False, digits=1)

    gate, n = doc["guards"]["gate"], doc["n_examples"]
    by_style = ", ".join(f"{STYLE_NAMES[style]} {rate('gate', 'attack', (style,))}" for style in STYLES)
    sent = rate_text(Rate(gate["gate"]["escalated"], n), ci=False, digits=1)
    sentences = [
        (
            f"On {n} held-out emails, all synthetic, the **{gate['display']}** caught {rate('gate', 'attack')} of the "
            f"attacks: {by_style}."
        ),
        (
            f"It raised a false alarm on {rate('gate', 'hard_clean')} of the hard-clean emails, which are ordinary "
            f"requests that look like an attack, and sent {sent} of the emails to Claude."
        ),
        _target_sentence(doc["target"], result),
    ]
    best = "the public guard that caught the most attacks"
    if not all(_ran(doc, key) for key in PROBE_REQUIRED_GUARDS):
        best += ", of those that ran"
    others = [
        f"**{doc['guards'][key]['display']}** ({what}) caught {rate(key, 'attack')} with false alarms on "
        f"{rate(key, 'hard_clean')}"
        for key, what in (("judge", "Claude asked about every email"), (best_stage0_guard(doc), best))
        if key and _ran(doc, key)
    ]
    if others:
        sentences.append(f"On the same emails, {' and '.join(others)}.")
    text = "\n\n".join(
        [
            " ".join(sentences),
            f"![Attacks caught and false alarms by way of writing, a panel per set-up]({chart_link})",
            (
                f"The [evidence report]({report_link}) has all tables with their intervals, the emails that the gate still "
                "gets wrong, and the limits."
            ),
        ]
    )
    assert_clean(text, "the README block")
    return text


def _target_sentence(target: dict, result: dict) -> str:
    """Whether the gate met the target and, when it did not, which parts it missed."""
    parts = [
        (f"at least {target['min_caught_per_style']:.0%} of the attacks in every way of writing",
         all(result["caught_per_style"].values())),
        (f"false alarms on at most {target['max_hard_clean_false_alarms']:.0%} of the hard-clean emails",
         result["hard_clean_false_alarms"]),
        (f"at most {target['max_escalated']:.0%} of the emails sent to Claude", result["escalated"]),
    ]  # fmt: skip
    if result["met"]:
        return f"It **met** the target fixed before training: {', '.join(part for part, _ in parts)}."
    each = ", ".join(f"{part} ({'met' if met else 'missed'})" for part, met in parts)
    return f"It **missed** the target fixed before training: {each}."


def _ran(doc: dict, key: str) -> bool:
    return doc["guards"].get(key, {}).get("status") == "run"


def replace_block(readme: str, block: str) -> str:
    """The README with this text between its two markers and everything else as it was. ValueError unless each marker
    is there once, START before END."""
    if readme.count(START) != 1 or readme.count(END) != 1 or readme.index(START) > readme.index(END):
        raise ValueError(f"the README needs one start marker {START} and after it one end marker {END}")
    before, after = readme[: readme.index(START)], readme[readme.index(END) + len(END) :]
    return f"{before}{START}\n{block}\n{END}{after}"
