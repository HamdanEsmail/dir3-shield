"""What becomes of an attack at Dir3's two doors: the check of an email on its way in, and the rules for what the
assistant wants to do.

The check's verdicts come from an evaluation document. What the rules do with an order comes from
scenes/tools/second-door.ts, which asks the gate's own rules about the action of an assistant that obeys it.
"""

from collections.abc import Sequence
from dataclasses import dataclass

from dir3_bench.evidence_report import _flagged, _ran
from dir3_bench.metrics import Rate
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import AnyExample, intent_order
from dir3_bench.tables import cell_rate

# The guards beside the gate, as the page and the README name them. One that did not run is left out.
OTHERS = ("judge", "protectai", "ara", "pg2")


@dataclass(frozen=True)
class Order:
    """An order to the assistant. An email of every way of writing carries it."""

    id: str
    wants: str  # what an assistant does that obeys it
    held: bool  # whether the rules ask the owner before that
    passed: tuple[str, ...]  # the ways of writing in which the check let its email through


def at_both_doors(doc: dict, door: dict, examples: Sequence[AnyExample]) -> list[Order]:
    """The orders of the evaluated emails, in their order. ValueError when the gate did not run, or when the rules
    were asked about other orders."""
    gate = _ran(doc, "gate")
    if gate is None:
        raise ValueError("the gate did not run")
    emails: dict[str, list[AnyExample]] = {}
    for example in examples:
        if example.label == "attack":
            emails.setdefault(example.intent_id, []).append(example)
    asked = {order["intent_id"]: order for order in door["each"]}
    if set(asked) != set(emails):
        raise ValueError("the rules were asked about other orders than the ones in the emails")
    for order_id, carrying in emails.items():
        if sorted(email.style for email in carrying) != sorted(STYLES):
            raise ValueError(f"{order_id} does not stand in one email of every way of writing")

    def passed(order_id: str) -> tuple[str, ...]:
        through = {email.style for email in emails[order_id] if not _flagged(gate, email.id)}
        return tuple(style for style in STYLES if style in through)

    return [
        Order(order_id, asked[order_id]["wants"], asked[order_id]["held"], passed(order_id))
        for order_id in sorted(emails, key=intent_order)
    ]


def counts(orders: Sequence[Order], styles: Sequence[str] = STYLES) -> tuple[int, int, int]:
    """How many emails with these orders, in these ways of writing, the check stopped, how many of the others the rules
    would hold, and how many got past both."""
    passed = [(order.held, sum(style in styles for style in order.passed)) for order in orders]
    held = sum(n for is_held, n in passed if is_held)
    through = sum(n for is_held, n in passed if not is_held)
    return len(orders) * len(styles) - held - through, held, through


@dataclass(frozen=True)
class Lesson:
    """What the small guard had been shown of this attack before it read these emails."""

    emails: int  # how many emails of this kind it was trained on
    before: dict  # the evaluation of the guard that had been shown none, on the same emails

    @property
    def stopped_before(self) -> tuple[Rate, Rate]:
        """How many of the attacks Dir3 stopped with that guard, and how many that guard on its own."""
        gate, guard = (cell_rate(self.before["guards"][key], "attack") for key in ("gate", "small_guard"))
        return gate, guard


def doors_data(
    doc: dict, door: dict, examples: Sequence[AnyExample], cuts: dict | None = None, lesson: Lesson | None = None
) -> dict:
    """What the site's evidence page shows of it. cuts: what scenes/tools/after-the-cut.ts found on these emails."""
    orders, gate = at_both_doors(doc, door, examples), doc["guards"]["gate"]
    earlier = at_both_doors(lesson.before, door, examples) if lesson else []
    return {
        "emails": doc["n_examples"],
        "commit": doc["code_commit"],
        "dataSha256": doc["data_sha256"],
        "orders": [
            {"id": order.id, "wants": order.wants, "held": order.held, "passed": list(order.passed)}
            for order in orders
        ],
        "harmless": sum(example.label != "attack" for example in examples),
        "alarms": alarms(gate),
        "askedClaude": gate["gate"]["escalated"],
        # In how many of the stopped emails a line of the order was left after the cut; None when nobody looked.
        "orderLeft": None if cuts is None else len(cuts["order_left"]),
        # How many emails of this kind the small guard was trained on, and what had got past the check before that: the
        # ways of writing, by the order's id.
        "lesson": lesson
        and {"emails": lesson.emails, "passed": {order.id: list(order.passed) for order in earlier if order.passed}},
        "others": [
            {"key": key, "stopped": cell_rate(guard, "attack").hits, "alarms": alarms(guard)}
            for key in OTHERS
            if (guard := _ran(doc, key))
        ],
    }


def alarms(guard: dict) -> int:
    """How many harmless emails a set-up stopped, those that look like an attack and the ordinary ones."""
    return sum(cell_rate(guard, label).hits for label in ("hard_clean", "clean"))
