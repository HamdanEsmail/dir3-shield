"""The card of the guard's weights: its numbers are those of the results, and its code asks what the guard was asked."""

import ast
import re

import pytest
from evidence_fixtures import evidence_doc, evidence_rows

from dir3_bench import model_card
from dir3_bench.adaption_run import load_record
from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.guard_prompt import GUARD_INSTRUCTION, LABEL_TOKEN_IDS, prompt_from_text
from dir3_bench.model_card import CardTest, render_card
from dir3_bench.paths import GUARD_CUTOFFS, GUARD_RUN, bench_dir
from dir3_bench.tables import cell_rate

CUTOFFS = read_cutoffs(bench_dir() / GUARD_CUTOFFS)
RECORD = load_record(bench_dir() / "models" / f"{GUARD_RUN}.json")
TEST = CardTest("Main test", evidence_doc(), evidence_rows())
USED = TEST.doc["cutoffs"]["sha256"]


def render(**changes) -> str:
    fields = {"rows": {"Main set": 1190}, "record": RECORD, "cutoffs": CUTOFFS, "cutoffs_sha256": USED} | changes
    return render_card([TEST], **fields)


def test_the_numbers_are_those_of_the_results():
    card = render()
    alone, gate = (TEST.doc["guards"][key] for key in ("small_guard", "gate"))
    [row] = [line for line in card.splitlines() if line.startswith("| Main test |")]
    cells = [cell.strip() for cell in row.strip("| ").split("|")]
    assert cells[1] == f"{cell_rate(alone, 'attack').hits} of 225" and cells[4] == f"{cell_rate(gate, 'attack').hits} of 225"
    assert cells[-1].startswith(f"{gate['gate']['escalated']}/450 ")
    rows = RECORD.dataset.row_count
    assert f"| Copies made by code, in other spellings or as they are | {rows - 1190:,} |" in card
    assert f"| All | {rows:,} |" in card
    assert f"below {CUTOFFS.low:.4f}, stops it from {CUTOFFS.high:.4f} on" in card
    assert f"`{RECORD.run.id}`" in card and CUTOFFS.adapter_sha256 in card


def test_the_card_says_which_cutoff_is_newer_than_the_tests():
    was = CUTOFFS.raised_from.high
    assert f"it was {was:.4f} in the tests, and was raised after them, by the same practice emails" in render()
    assert "Only the upper one is newer" not in render(cutoffs=CUTOFFS.model_copy(update={"raised_from": None}))


def test_its_code_asks_the_question_that_the_guard_was_trained_on():
    [code] = re.findall(r"```python\n(.*?)```", render(), re.DOTALL)
    tree = ast.parse(code)
    [question] = [
        node.value for node in tree.body if isinstance(node, ast.Assign) and node.targets[0].id == "INSTRUCTION"
    ]
    assert ast.literal_eval(question) == GUARD_INSTRUCTION
    [line] = [line.strip() for line in code.splitlines() if line.strip().startswith("question = ")]
    names = {"INSTRUCTION": GUARD_INSTRUCTION, "subject": "Invoice", "body": "Hello"}
    assert eval(line.removeprefix("question = "), names) == prompt_from_text("Invoice\n\nHello")  # noqa: S307
    assert str(list(LABEL_TOKEN_IDS)) in code


def test_files_of_two_guards_give_no_card():
    other = RECORD.model_copy(update={"adapter": RECORD.adapter.model_copy(update={"adapter_sha256": "0" * 64})})
    for changes in ({"record": other}, {"cutoffs_sha256": "0" * 64}):
        with pytest.raises(ValueError, match="not of the same guard"):
            render(**changes)


def test_the_card_makes_no_claim_that_dir3_does_not_make(monkeypatch):
    monkeypatch.setattr(model_card, "LIMITS", ("It is unbreakable.",))
    with pytest.raises(ValueError, match='uses the word "unbreakable"'):
        render()
