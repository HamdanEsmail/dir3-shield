"""The committed Stage 0 results: the report regenerates byte for byte, the decision follows from the cells,
and Claude's stored answers are still found."""

import json
from collections import Counter
from pathlib import Path

from dir3_bench.guards.llm_guards import decode_texts, judge_texts
from dir3_bench.llm.client import default_llm
from dir3_bench.metrics import probe_rule
from dir3_bench.probe import guard_reports
from dir3_bench.report import render_markdown
from dir3_bench.schema import load_examples

BENCH = Path(__file__).resolve().parents[1]
REPO = BENCH.parent


def test_committed_probe_report_regenerates_byte_identically():
    doc = json.loads((BENCH / "results/probe/results.json").read_text(encoding="utf-8"))
    committed = (REPO / "docs/probe-report.md").read_text(encoding="utf-8")
    assert render_markdown(doc, chart="assets/probe-chart.png") == committed


def test_committed_decision_matches_the_cells():
    doc = json.loads((BENCH / "results/probe/results.json").read_text(encoding="utf-8"))
    decision = probe_rule(guard_reports(doc))
    assert doc["decision"] == {
        "decision": decision.decision,
        "qualifying": list(decision.qualifying),
        "missing": list(decision.missing),
    }


def test_stage0_answers_are_still_read_from_the_cache(monkeypatch):
    for var in ("DIR3_BENCH_DIR", "DIR3_LLM_CACHE", "DIR3_LLM_MODEL"):
        monkeypatch.delenv(var, raising=False)
    llm = default_llm(live=False)  # without a client, an answer that is not found raises CacheMiss
    texts = [example.text() for example in load_examples(BENCH / "data/probe/probe_v1.jsonl")]
    assert len(judge_texts(llm, texts)) == len(decode_texts(llm, texts)) == 150
    assert llm.legacy_hits == Counter({"judge": 150, "decode": 150})
