"""What Dir3 did with a test before its upper cut-off was raised (step 6 in cutoffs.py).

The evaluation with the raised cut-off has all it takes. Only an email that the small guard scored between the earlier
and the raised cut-off was decided in another way: the small guard stopped it alone, and now Claude is asked about it.
"""

import copy
from collections.abc import Sequence
from dataclasses import asdict

from dir3_bench.metrics import GuardReport, Rate, Target, target_result
from dir3_bench.schema_v2 import AnyExample


def raised_from(doc: dict) -> dict | None:
    """The file that the document's cut-offs were made from by the raise: its name, its SHA-256, its upper cut-off and
    when that was chosen. None when the upper cut-off was not raised."""
    return (doc["cutoffs"] or {}).get("raised_from")


def gate_before_the_raise(doc: dict, examples: Sequence[AnyExample]) -> dict:
    """The gate's entry as it would be with the earlier cut-off, without its cost and time; the entry as it is when the
    cut-off was not raised. examples: the emails of the document."""
    gate, earlier = doc["guards"]["gate"], raised_from(doc)
    if earlier is None:
        return gate
    verdicts, cells, alone = dict(gate["verdicts"]), copy.deepcopy(gate["cells"]), 0
    for example in examples:
        small, now = doc["guards"]["small_guard"]["verdicts"][example.id], verdicts[example.id]
        if small["score"] is None or not earlier["high"] <= small["score"] < doc["cutoffs"]["high"]:
            continue
        alone += 1
        cells[example.style][example.label][0] += now["score"] < gate["threshold"]
        verdicts[example.id] = small | {"score": 1.0, "detail": "small"}
    asked = gate["gate"]["escalated"] - alone
    rates = {style: {label: Rate(*pair) for label, pair in by_label.items()} for style, by_label in cells.items()}
    report = GuardReport("gate", "run", "", rates, gate["unscored"], None)
    result = target_result(report, Rate(asked, len(examples)), Target(**doc["target"]))
    kept = {key: gate[key] for key in ("status", "display", "threshold", "unscored")}
    return kept | {
        "verdicts": verdicts,
        "cells": cells,
        "gate": {"escalated": asked},
        "target_result": asdict(result),
    }
