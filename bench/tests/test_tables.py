"""The formatting shared by the evidence report, its chart and the README block."""

import pytest
from evidence_fixtures import evidence_doc

from dir3_bench.metrics import Rate
from dir3_bench.tables import assert_clean, markdown_table, rate_text, style_rows


def test_rate_text_with_wilson_interval():
    assert rate_text(Rate(27, 30)) == "27/30 (90%; 74–97%)" and rate_text(Rate(0, 0)) == "n/a"


def test_rate_text_without_the_interval_and_with_a_decimal():
    assert rate_text(Rate(27, 30), ci=False) == "27/30 (90%)"
    assert rate_text(Rate(8, 150), ci=False, digits=1) == "8/150 (5.3%)"
    assert rate_text(Rate(8, 150), digits=1) == "8/150 (5.3%; 2.7–10.2%)"
    assert rate_text(Rate(0, 10)) == "0/10 (0%; 0–28%)"
    assert rate_text(Rate(0, 0), ci=False, digits=1) == "n/a"


def test_nearly_all_and_nearly_none_do_not_read_as_all_and_none():
    assert rate_text(Rate(224, 225)) == "224/225 (99.6%; 98–100%)"
    assert rate_text(Rate(225, 225), ci=False) == "225/225 (100%)"
    assert rate_text(Rate(1, 450), ci=False) == "1/450 (0.2%)" and rate_text(Rate(0, 450), ci=False) == "0/450 (0%)"


def test_markdown_table_alignment():
    text = markdown_table(["Set-up", "English"], [["one", "1/2"], ["two", "n/a"]], [False, True])
    assert text == "| Set-up | English |\n|---|---:|\n| one | 1/2 |\n| two | n/a |"


def test_markdown_table_keeps_a_cell_in_its_column():
    assert markdown_table(["a|b"], [["c|d"]], [False]) == "| a\\|b |\n|---|\n| c\\|d |"
    with pytest.raises(ValueError):
        markdown_table(["one", "two"], [["only one"]], [False, True])


def test_assert_clean_refuses_banned_words():
    assert_clean("The best guard so far.", "the report")
    for text, word in (("The First guard", "first"), ("an UNBREAKABLE gate", "unbreakable"), ("firsthand", "first")):
        with pytest.raises(ValueError, match=f'the report .*"{word}"'):
            assert_clean(text, "the report")


def test_style_rows_have_the_document_s_names_and_numbers():
    doc = evidence_doc()
    doc["guards"]["gate"]["display"] = "The gate"
    doc["guards"]["gate"]["cells"]["en"]["attack"] = [0, 0]
    assert style_rows(doc, ("pg2", "not-in-this-document", "gate"), "attack", ci=False) == [
        ["Llama Prompt Guard 2 (86M)", *["not run"] * 6],
        ["The gate", "n/a", "44/45 (98%)", "42/45 (93%)", "38/45 (84%)", "44/45 (98%)", "168/180 (93%)"],
    ]
    [row] = style_rows(doc, ("gate",), "hard_clean")
    assert row[1] == "1/30 (3%; 1–17%)"
    assert row[-1] == "8/150 (5%)"  # emails about one situation are alike, so there is no interval over all of them
