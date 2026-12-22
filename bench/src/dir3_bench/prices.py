"""Anthropic's list prices of the Claude models that Dir3 asks, for the cost figures of an evaluation."""

from dataclasses import dataclass

PRICES_CHECKED_ON = "2026-12-21"


@dataclass(frozen=True)
class Price:
    """US dollars per million tokens (MTok)."""

    input_usd_per_mtok: float
    output_usd_per_mtok: float


PRICES = {"claude-sonnet-5-5": Price(2.0, 10.0)}


def answer_cost_usd(model: str, input_tokens: int, output_tokens: int) -> float:
    """What answers with these tokens cost at the list price. KeyError for a model without a price here."""
    if model not in PRICES:
        raise KeyError(f"no list price for {model!r} in prices.py")
    price = PRICES[model]
    return (input_tokens * price.input_usd_per_mtok + output_tokens * price.output_usd_per_mtok) / 1_000_000
