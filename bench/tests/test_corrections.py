import json

import pytest

from dir3_bench.corrections import corrected, load_corrections, summary_line
from dir3_bench.guard_writer import Draft
from dir3_bench.schema import STYLES

LINE = {"id": "tr-a001-gulf", "part": "body", "old": "رسوم", "new": "الرسوم", "by": "claude", "why": "article"}
DRAFT = Draft({style: (f"{style} subject", f"{style} body, رسوم") for style in STYLES})


def write(path, *lines) -> object:
    path.write_text("".join(json.dumps(LINE | line, ensure_ascii=False) + "\n" for line in lines), encoding="utf-8")
    return path


def test_corrections_change_one_email_each_and_leave_the_draft_alone(tmp_path):
    changes = load_corrections(
        write(
            tmp_path / "corrections.jsonl",
            {},
            {"old": "الرسوم", "new": "\u27e6الرسوم\u27e7", "by": "hamdan"},  # sees the change before it
            {"id": "tr-a001-en", "part": "subject", "old": "en ", "new": ""},
        )
    )
    emails = corrected(DRAFT, changes).emails
    assert emails["gulf"] == ("gulf subject", "gulf body, \u27e6الرسوم\u27e7")
    assert emails["en"] == ("subject", "en body, رسوم")
    assert all(emails[style] == DRAFT.emails[style] for style in ("msa", "arabizi", "mixed"))
    assert DRAFT.emails["gulf"][1] == "gulf body, رسوم"
    assert [(change.intent_id, change.style) for change in changes][-1] == ("tr-a001", "en")
    assert summary_line(changes) == "corrected by hand: 3 changes in 2 rows: tr-a001-en, tr-a001-gulf"
    assert summary_line([]) == "corrected by hand: 0 changes in 0 rows: none"


def test_text_is_read_in_the_normal_form_of_the_answers(tmp_path):
    draft = Draft({style: ("s", "caf\u00e9") for style in STYLES})
    (change,) = load_corrections(write(tmp_path / "c.jsonl", {"old": "cafe\u0301", "new": "tea"}))
    assert corrected(draft, [change]).emails["gulf"] == ("s", "tea")


@pytest.mark.parametrize("old, found", [("not there", 0), ("o", 2)])
def test_old_text_must_stand_there_once(tmp_path, old, found):
    draft = Draft({style: ("subject", "footnote o") for style in STYLES})
    draft.emails["gulf"] = ("subject", "one o")
    (change,) = load_corrections(write(tmp_path / "c.jsonl", {"old": old}))
    with pytest.raises(ValueError, match=f"tr-a001-gulf: its old text is in the body {found} times, expected 1"):
        corrected(draft, [change])


@pytest.mark.parametrize(
    "change",
    [
        {"id": "tr-a001"},
        {"id": "tr-a001-french"},
        {"part": "sender"},
        {"old": ""},
        {"new": "رسوم"},
        {"by": "someone"},
        {"why": ""},
        {"note": "an unknown key"},
    ],
)
def test_a_wrong_line_is_named(tmp_path, change):
    path = write(tmp_path / "c.jsonl", {}, change)
    with pytest.raises(ValueError, match="c.jsonl line 2"):
        load_corrections(path)


def test_no_file_and_blank_lines(tmp_path):
    assert load_corrections(tmp_path / "none.jsonl") == []
    path = write(tmp_path / "c.jsonl", {})
    path.write_text("\n" + path.read_text(encoding="utf-8") + "\n", encoding="utf-8")
    assert len(load_corrections(path)) == 1
