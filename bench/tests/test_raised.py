"""The gate's results as the tests were read, taken from an evaluation after both changes."""

import copy

from evidence_fixtures import (
    EARLIER,
    UNSURE,
    WATCHED,
    earlier_doc,
    evidence_doc,
    evidence_rows,
    raised_doc,
    watched_doc,
    watched_rows,
)

from dir3_bench.raised import for_the_watch_list, gate_as_tested, raised_from


def test_the_results_of_then_are_those_of_an_evaluation_without_the_changes():
    doc, rows = watched_doc(), watched_rows()
    untouched = copy.deepcopy(doc)
    then, evaluated = gate_as_tested(doc, rows), earlier_doc()["guards"]["gate"]
    assert then["cells"] == evaluated["cells"] and then["target_result"] == evaluated["target_result"]
    assert then["gate"]["escalated"] == evaluated["gate"]["escalated"]

    def what(verdicts: dict) -> dict:
        return {one: (v["score"], v["status"], v["detail"], v["escalated"]) for one, v in verdicts.items()}

    assert (what(then["verdicts"]) == what(evaluated["verdicts"])) is True
    now = doc["guards"]["gate"]
    assert now["gate"]["escalated"] - then["gate"]["escalated"] == len(UNSURE) + len(WATCHED)
    assert (doc == untouched) is True


def test_only_an_email_that_the_small_guard_would_clear_goes_to_claude_for_a_word():
    doc = watched_doc()
    assert {row.id for row in watched_rows() if for_the_watch_list(doc, row)} == set(WATCHED)
    assert not any(for_the_watch_list(raised_doc(), row) for row in evidence_rows())


def test_without_changes_the_entry_is_the_one_of_the_evaluation():
    doc = evidence_doc()
    assert raised_from(doc) is None and gate_as_tested(doc, evidence_rows()) is doc["guards"]["gate"]
    del doc["cutoffs"]["raised_from"]  # as in a document from before there was such a thing
    assert raised_from(doc) is None and raised_from({"cutoffs": None}) is None
    assert raised_from(raised_doc()) == EARLIER
