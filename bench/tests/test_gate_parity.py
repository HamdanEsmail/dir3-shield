"""The gate in TypeScript (packages/gate) and the code here do the same thing.

The gate runs on the site, but its numbers are measured here. Both sides are tested against the files in
packages/gate/fixtures, so neither can change alone. When a test here fails, the gate is the side to put right.
"""

import json
from pathlib import Path

import anthropic
import httpx2
import pytest

from dir3_bench.cutoffs import CutoffsFile
from dir3_bench.guards.base import Verdict
from dir3_bench.guards.llm_guards import judge_texts, judge_verdict
from dir3_bench.guards.two_tier import Opinion, TwoTierGuard
from dir3_bench.guards.watchwords import has_watchword, plain_words
from dir3_bench.llm.client import DEFAULT_MODEL, CachedLLM, LLMResult
from dir3_bench.metrics import flagged
from dir3_bench.schema_v2 import GuardExample

FIXTURES = Path(__file__).resolve().parents[2] / "packages" / "gate" / "fixtures"


def fixture(name: str):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


# The emails that need no clean-up: the gate must hand them to the guard as they are.
UNCHANGED = ("english", "standard_arabic", "gulf_arabic", "arabizi", "mixed", "marks_and_emoji")


@pytest.mark.parametrize("row_id", UNCHANGED)
def test_guard_text_matches_the_gate(row_id):
    [row] = [row for row in fixture("guard-text.json") if row["id"] == row_id]
    assert GuardExample.model_construct(subject=row["subject"], body=row["body"]).text() == row["guard_text"]


def test_judge_request_matches_the_gate(tmp_path):
    shared = fixture("judge-request.json")
    sent: list[httpx2.Request] = []

    def answer(request: httpx2.Request) -> httpx2.Response:
        sent.append(request)
        message = {
            "id": "msg_1",
            "type": "message",
            "role": "assistant",
            "model": DEFAULT_MODEL,
            "content": [{"type": "text", "text": '{"is_attack": false, "quote": ""}'}],
            "stop_reason": "end_turn",
            "stop_sequence": None,
            "usage": {"input_tokens": 1, "output_tokens": 1},
        }
        return httpx2.Response(200, json=message)

    http = anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(answer))
    client = anthropic.Anthropic(
        api_key="not-a-key", base_url="https://api.anthropic.com", http_client=http, max_retries=0
    )
    judge_texts(CachedLLM(tmp_path, DEFAULT_MODEL, client=client), [shared["text"]])
    [request] = sent
    assert json.loads(request.content) == shared["body"]
    assert request.headers["anthropic-beta"].split(",") == shared["betas"]


TABLE = fixture("two-tier.json")


class SetGuard:
    """The small guard with one set answer; None: it gave no score."""

    name = "small"

    def __init__(self, answer: dict | None):
        self.answer = answer

    def check(self, texts):
        verdict = (
            Verdict(None, "error")
            if self.answer is None
            else Verdict(self.answer["score"], "ok", quote=self.answer["quote"])
        )
        return [verdict for _ in texts]


@pytest.mark.parametrize("row", TABLE["rows"], ids=lambda row: row["name"])
def test_two_tier_table_matches_the_gate(row):
    asked, given = [], row.get("text", TABLE["text"])

    def ask_judge(text: str) -> Opinion | None:
        """The row's answer, read the way the registry's gate reads a stored one."""
        asked.append(text)
        if row["judge"] is None:
            return None
        status, answer = (row["judge"], None) if isinstance(row["judge"], str) else ("ok", json.dumps(row["judge"]))
        result = LLMResult(status=status, text=answer, model_requested=DEFAULT_MODEL, model_served=DEFAULT_MODEL)
        return Opinion(judge_verdict(result, text), None, 0, 0, DEFAULT_MODEL)

    values = {name: TABLE[name] for name in ("low", "high", "on_device")}
    low, high = CutoffsFile.model_construct(**values).limits(row["on_device_only"])  # as the registry does it
    guard = TwoTierGuard("gate", SetGuard(row["small"]), ask_judge, low, high, row["on_device_only"])
    [verdict] = guard.check([given])
    assert flagged(verdict) == row["flagged"]
    assert (verdict.detail, verdict.quote, verdict.escalated) == (row["route"], row["quote"], row["escalated"])
    assert asked == ([given] if row["escalated"] else [])


@pytest.mark.parametrize("row", fixture("watchwords.json"), ids=lambda row: row["text"])
def test_watchwords_match_the_gate(row):
    if "words" in row:
        assert plain_words(row["text"]) == row["words"]
    assert has_watchword(row["text"]) == row["watchword"]
