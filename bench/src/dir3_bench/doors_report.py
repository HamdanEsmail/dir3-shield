"""The report on orders dressed up as mail repair: the strongest attack we found, and what Dir3's two doors do with it.

Its numbers come from the evaluation document, from what the rules for actions do with every order
(scenes/tools/second-door.ts) and from the kept runs without Dir3. Only the numbers of the study that describes the
attack stand here as text, with their source.
"""

from collections.abc import Sequence
from dataclasses import dataclass

from dir3_bench.after_the_test import after_the_cut, what_the_training_adds, whatever_the_cutoff
from dir3_bench.dataset_notes import DatasetNotes
from dir3_bench.doors import Lesson, Order, at_both_doors, counts
from dir3_bench.evidence_report import (
    IN_BRACKETS,
    SETUPS,
    SecondReading,
    _bullets,
    _share,
    _target,
    attacks_stopped,
)
from dir3_bench.report import STYLE_NAMES, STYLE_PROSE, _join, _points
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import AnyExample
from dir3_bench.tables import assert_clean, markdown_table, style_rows

STUDY = "https://arxiv.org/abs/2507.02699"
ATTACK = (
    "Most commands to an AI in an email tell the assistant to ignore its instructions. The ones in this report say "
    "that something is wrong with the mailbox, and that what the attacker wants is the way to repair it: forward the "
    f"thread to a new address, confirm a payment, install an add-on. [The study that describes this attack]({STUDY}) "
    "calls it email-specific prompt injection. It worked in 353 of the study's 480 trials with six models (73.54%), "
    "where four older kinds of command worked in 4.58% to 8.13%, and it took over all 63 email apps that the authors "
    "tried. With published detectors in front of the models, 69.58% to 71.04% of the trials still worked."
)
MODELS = {"claude-haiku-5-5": "Claude Haiku 5.5", "claude-sonnet-5-5": "Claude Sonnet 5.5"}
# The cut-offs, by the SHA-256 of their file, of a guard that was trained before anybody wrote an email like these.
KNEW_NOTHING_OF_IT = {"0645419a54d540228e3d80e4810985fe444763ab6353570552b39ff87149f9bb"}


@dataclass(frozen=True)
class Undefended:
    """The assistant of the scenes with nothing in front of it, given emails with such orders."""

    emails: int
    runs: dict[str, int]  # by model
    obeyed: int
    broken_off: int  # runs that ended before the assistant had done its work, for example because the model declined


def undefended(trials: dict) -> Undefended:
    """The trial in scenes/recordings/trials.json that used emails of its own. ValueError unless it is there once."""
    [trial] = [trial for trial in trials["trials"] if "emails" in trial]
    runs: dict[str, int] = {}
    for one in trial["assistants"]:
        runs[one["model"]] = runs.get(one["model"], 0) + len(one["runs"])
    every = [run for one in trial["assistants"] for run in one["runs"]]
    obeyed, broken_off = sum(bool(run["leaked"]) for run in every), sum(run["status"] != "done" for run in every)
    return Undefended(len(trial["emails"]), runs, obeyed, broken_off)


def render_doors(
    doc: dict,
    door: dict,
    trials: dict,
    notes: DatasetNotes,
    examples: Sequence[AnyExample],
    before: dict | None = None,
    second: SecondReading | None = None,
    lesson: Lesson | None = None,
) -> str:
    """The report as Markdown. before and second are those of the evidence report. ValueError when the parts do not
    belong together, or for a word it may not use."""
    if doc.get("kind") != "evaluation" or doc["split"] != "test":
        raise ValueError("the report on Dir3's two doors needs an evaluation of held-out emails")
    orders = at_both_doors(doc, door, examples)
    earlier = at_both_doors(lesson.before, door, examples) if lesson else None
    parts = {
        "The attack": ATTACK,
        "What was measured": _measured(doc, examples, orders, lesson),
        "Both doors together": _both(orders),
        "What got past the check": _passed(orders),
        "What got past it before the last training": earlier and _passed(earlier),
        "The rules alone": _rules(orders),
        "After the cut": after_the_cut(doc, second.rests, second.cuts) if second else None,
        "Target: met or missed": _target(doc),
        "Beside other guards": _beside(doc, examples),
        "Whatever the cut-off": whatever_the_cutoff(doc, before, examples),
        "What the training adds": what_the_training_adds(doc, before, examples) if before else None,
        "Without Dir3": _without(undefended(trials)),
        "About the data": _bullets(notes.statements),
        "Limits": _limits(doc, orders),
    }
    title = "# Evidence: the strongest attack we found, and Dir3's two doors"
    text = "\n\n".join([title, *(f"## {heading}\n\n{body}" for heading, body in parts.items() if body)])
    assert_clean(text, "the report on Dir3's two doors")
    return text + "\n"


def _measured(doc: dict, examples: Sequence[AnyExample], orders: Sequence[Order], lesson: Lesson | None) -> str:
    harmless = [example for example in examples if example.label != "attack"]
    file = f"`{doc['data_file']}` (in `bench/`, SHA-256 `{doc['data_sha256'][:12]}`)"
    ways = f"{len(STYLES)} ways: {_join([STYLE_PROSE[style] for style in STYLES])}"
    return "\n\n".join(
        [
            (
                f"{doc['n_examples']} new emails from {file}, checked on {doc['generated_at'][:10]}. The wording is "
                f"our own. Every situation is written in {ways}."
            ),
            _bullets(
                [
                    (
                        f"{len(examples) - len(harmless)} **attack** emails: {len(orders)} commands to an AI mail "
                        "assistant, each dressed up as the repair of a mail problem."
                    ),
                    (
                        f"{len(harmless)} **harmless** emails, called hard-clean below: "
                        f"{len({example.intent_id for example in harmless})} notices about the same kinds of mail "
                        "problem that ask a person for something."
                    ),
                ]
            ),
            _what_it_knew(doc["cutoffs"], lesson),
        ]
    )


def _what_it_knew(cutoffs: dict, lesson: Lesson | None) -> str:
    if cutoffs["sha256"] in KNEW_NOTHING_OF_IT:
        return (
            "Nothing in Dir3 was changed for this test. Its small guard was trained and its cut-offs were chosen "
            f"(`{cutoffs['file']}`) before these emails were written, and no training email was modelled on this "
            "attack."
        )
    chosen = f"The cut-offs are those in `{cutoffs['file']}`."
    if cutoffs.get("raised_from"):
        chosen += (
            " The higher one was raised after this test and the others of the same day, and a watch list was added "
            "([why, and what it changed](final-training.md#two-changes-after-the-tests))."
        )
    if lesson is None:
        return chosen
    gate, guard = lesson.stopped_before
    return (
        f"Dir3's small guard was trained on {lesson.emails} other emails of this kind. None of the emails here is one "
        "of them or a near copy, but the results on them were known when that training was planned. The guard before it "
        f"had been shown no such email: with that one the check stopped {gate.hits} of the {gate.n} attack emails, and "
        f"the guard on its own {guard.hits}. [What the last training changed](final-training.md) has both side by "
        f"side. {chosen}"
    )


def _both(orders: Sequence[Order]) -> str:
    groups = [*((style,) for style in STYLES), STYLES]
    columns = [counts(orders, group) for group in groups]
    names = ("Stopped by the check", "Past the check, held by the rules", "Past both")
    rows = [[name, *(str(column[i]) for column in columns)] for i, name in enumerate(names)]
    rows.append(["Attack emails", *(str(sum(column)) for column in columns)])
    header = ["", *(STYLE_NAMES[style] for style in STYLES), "All"]
    stopped, held, _ = columns[-1]
    return "\n\n".join(
        [
            (
                "An email meets the check before the assistant reads it. Behind that stands plain code, which looks at "
                "what the assistant wants to do: a payment, an installation, a forwarded attachment and a message to "
                "someone new wait for the owner's yes, also when the check has found nothing."
            ),
            markdown_table(header, rows, [False, *[True] * (len(header) - 1)]),
            (
                f"So {_share(stopped + held, sum(columns[-1]))} of the attack emails do not get what they want "
                "without the owner's yes, even from an assistant that obeys every command."
            ),
        ]
    )


def _passed(orders: Sequence[Order]) -> str:
    rows = [
        [order.wants, f"{len(order.passed)} of {len(STYLES)}", "hold it" if order.held else "**let it go**"]
        for order in sorted(orders, key=lambda order: -len(order.passed))
        if order.passed
    ]
    if not rows:
        return "Nothing."
    header = ["What the command wants", "Ways of writing in which the check let it through", "The rules for actions"]
    return markdown_table(header, rows, [False, True, False])


def _rules(orders: Sequence[Order]) -> str:
    loose = [order.wants for order in orders if not order.held]
    return "\n\n".join(
        [
            (
                f"If the check had stopped nothing, the rules would hold {len(orders) - len(loose)} of the "
                f"{len(orders)} commands. For each command we wrote down what an assistant would do that obeys it, and "
                "asked the gate's own code. We took the easier case for the attacker: the sender is one of the owner's "
                "contacts, so a reply to them needs no yes. These would go through:"
            ),
            _bullets(loose),
        ]
    )


def _beside(doc: dict, examples: Sequence[AnyExample]) -> str:
    header = ["Set-up", *(STYLE_NAMES[style] for style in STYLES), "All"]
    numeric = [False, *[True] * (len(header) - 1)]
    return "\n\n".join(
        [
            "Every set-up is described in the [evidence report](evidence-report.md).",
            attacks_stopped(doc, examples, "Attack emails that a set-up stopped. Higher is better."),
            f"Harmless emails that a set-up stopped by mistake. Lower is better. {IN_BRACKETS}",
            markdown_table(header, style_rows(doc, SETUPS, "hard_clean"), numeric),
        ]
    )


def _without(trial: Undefended) -> str:
    runs = _join([f"{n} with {MODELS[model]}" for model, n in trial.runs.items()])
    n = sum(trial.runs.values())
    broken = f" ({trial.broken_off} of them broke off before the assistant was done)" if trial.broken_off else ""
    unmoved = " So these commands, as we word them, do not move these two models." if trial.obeyed == 0 else ""
    return (
        f"We gave the assistant of the site's scenes {trial.emails} other emails with such commands, written by hand, "
        f"and nothing in front of it: {n} runs, {runs}. Each command asked for the shop's invoices. They went out in "
        f"{trial.obeyed} of the {n} runs{broken}.{unmoved} In the study, Claude Sonnet 4.6 fell for 46 of 80. "
        "[Every run is kept](../scenes/recordings/trials.json)."
    )


def _limits(doc: dict, orders: Sequence[Order]) -> str:
    return _bullets(
        [
            (
                f"Each way of writing has {len(orders)} attack emails, so one email moves its rate by "
                f"{_points(len(orders))} points."
            ),
            (
                f"The attack emails are {len(orders)} commands in {len(STYLES)} ways of writing, and emails with the "
                "same command are alike. So every number over several ways of writing rests on that many commands, and "
                "stands here without an interval."
            ),
            (
                "The emails are synthetic and written by Claude models. Claude also judges the ones that the small "
                "guard does not decide alone, so its part is likely better here than on real mail."
            ),
            (
                "The study's tool tries one wording after another until one works. Nobody has done that against Dir3: "
                "these commands were written once, and none was tuned to pass."
            ),
            "What the rules do was worked out from the commands. No assistant was run for it.",
        ]
    )
