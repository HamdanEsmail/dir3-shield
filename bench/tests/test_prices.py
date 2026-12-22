"""List prices of the Claude models, for the cost per 1,000 emails."""

import pytest

from dir3_bench.llm.client import DEFAULT_MODEL
from dir3_bench.prices import PRICES, PRICES_CHECKED_ON, answer_cost_usd


def test_sonnet_list_price():
    assert answer_cost_usd("claude-sonnet-5-5", 1_000_000, 0) == 2.0
    assert answer_cost_usd("claude-sonnet-5-5", 0, 1_000_000) == 10.0
    assert answer_cost_usd("claude-sonnet-5-5", 700, 40) == pytest.approx(0.0018)
    assert PRICES_CHECKED_ON == "2026-12-21"
    assert DEFAULT_MODEL in PRICES


def test_unknown_model_price_raises():
    with pytest.raises(KeyError, match="claude-of-tomorrow"):
        answer_cost_usd("claude-of-tomorrow", 1, 1)
