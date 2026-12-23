"""What Dir3 did with a test before the two changes that came after the tests.

The upper cut-off was raised (step 6 in cutoffs.py), and the watch list came (guards/watchwords.py). The evaluation with
both has all it takes. Only two kinds of email were decided in another way, by the small guard alone, and now Claude is
asked about them: it stopped the ones that it scored between the earlier and the raised cut-off, and cleared the ones up
to the lower cut-off that have a word from the watch list.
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


def for_the_watch_list(doc: dict, example: AnyExample) -> bool:
    """Whether the gate asked Claude about the email only because of a word in it."""
    score = doc["guards"]["small_guard"]["verdicts"][example.id]["score"]
    asked = doc["guards"]["gate"]["verdicts"][example.id].get("escalated")
    return bool(asked) and score is not None and score <= doc["cutoffs"]["low"]


def gate_as_tested(doc: dict, examples: Sequence[AnyExample]) -> dict:
    """The gate's entry as it would be without both changes, and without its cost and time; the entry as it is when the
    cut-off was not raised. examples: the emails of the document."""
    gate, earlier = doc["guards"]["gate"], raised_from(doc)
    if earlier is None:
        return gate
    verdicts, cells, alone = dict(gate["verdicts"]), copy.deepcopy(gate["cells"]), 0
    for example in examples:
        small, now = doc["guards"]["small_guard"]["verdicts"][example.id], verdicts[example.id]
        if for_the_watch_list(doc, example):
            then = 0.0
        elif small["score"] is not None and earlier["high"] <= small["score"] < doc["cutoffs"]["high"]:
            then = 1.0
        else:
            continue
        alone += 1
        cells[example.style][example.label][0] += int(then) - (now["score"] >= gate["threshold"])
        verdicts[example.id] = small | {"score": then, "detail": "small"}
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
