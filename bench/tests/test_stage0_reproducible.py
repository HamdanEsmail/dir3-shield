"""The committed Stage 0 results: the report regenerates byte for byte, and the decision follows from the cells."""

import json
from pathlib import Path

from dir3_bench.metrics import probe_rule
from dir3_bench.probe import guard_reports
from dir3_bench.report import render_markdown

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
