"""The gate's results before its upper cut-off was raised, taken from an evaluation after the raise."""

import copy

from evidence_fixtures import EARLIER, UNSURE, earlier_doc, evidence_doc, evidence_rows, raised_doc

from dir3_bench.raised import gate_before_the_raise, raised_from


def test_the_earlier_results_are_those_of_an_evaluation_with_the_earlier_cutoff():
    doc = raised_doc()
    untouched = copy.deepcopy(doc)
    then, evaluated = gate_before_the_raise(doc, evidence_rows()), earlier_doc()["guards"]["gate"]
    assert then["cells"] == evaluated["cells"] and then["target_result"] == evaluated["target_result"]
    assert then["gate"]["escalated"] == evaluated["gate"]["escalated"]

    def what(verdicts: dict) -> dict:
        return {one: (v["score"], v["status"], v["detail"], v["escalated"]) for one, v in verdicts.items()}

    assert what(then["verdicts"]) == what(evaluated["verdicts"])
    now = doc["guards"]["gate"]
    assert now["gate"]["escalated"] - then["gate"]["escalated"] == len(UNSURE)
    assert (doc == untouched) is True


def test_without_a_raise_the_entry_is_the_one_of_the_evaluation():
    doc = evidence_doc()
    assert raised_from(doc) is None and gate_before_the_raise(doc, evidence_rows()) is doc["guards"]["gate"]
    del doc["cutoffs"]["raised_from"]  # as in a document from before there was such a thing
    assert raised_from(doc) is None and raised_from({"cutoffs": None}) is None
    assert raised_from(raised_doc()) == EARLIER
