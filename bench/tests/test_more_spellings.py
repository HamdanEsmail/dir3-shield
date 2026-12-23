import re

import pytest

from dir3_bench.everyday_marks import with_everyday_marks
from dir3_bench.guard_prompt import guard_completion
from dir3_bench.more_spellings import LETTERS, _is_arabizi, respelled, with_more_spellings
from dir3_bench.paths import bench_dir
from dir3_bench.schema_v2 import load_guard_examples

GUARD = bench_dir() / "data" / "guard"
PLAIN = {"letters": "digits", "article": "el ", "conjunction": "w", "short_vowels": False}


@pytest.fixture(scope="module")
def written():
    return [row for name in ("train_v1", "train_repair_v1") for row in load_guard_examples(GUARD / f"{name}.jsonl")]


@pytest.mark.parametrize(
    ("letters", "expected"),
    [
        ("digits", "7ajz el ma6ba5 w el mabla'3 ma3 9ad8a ra2y"),
        ("kh and gh", "7ajz el ma6bakh w el mablagh ma3 9ad8a ra2y"),
        ("s and t", "7ajz el matba5 w el mabla'3 ma3 sad8a ra2y"),
        ("only 3 and 2", "hajz el matbakh w el mablagh ma3 sadqa ra2y"),
        ("no digits", "hajz el matbakh w el mablagh maa sadqa ray"),
    ],
)
def test_people_write_the_letters_of_arabizi_in_different_ways(letters, expected):
    text = "7ajz el ma6ba5 w el mabla'3 ma3 9ad8a ra2y"
    assert respelled(text, **{**PLAIN, "letters": letters}) == expected


def test_the_article_the_and_and_long_vowels_differ_too():
    assert respelled("El yoom w bokra el sa3a", **{**PLAIN, "article": "al "}) == "Al yoom w bokra al sa3a"
    assert respelled("El yoom w bokra el sa3a", **{**PLAIN, "article": "el"}) == "Elyoom w bokra elsa3a"
    assert respelled("el 14 7abba, el 5pm", **{**PLAIN, "article": "el"}) == "el 14 7abba, el 5pm"  # no "el14"
    assert respelled("7een w taa5eer", **{**PLAIN, "conjunction": "wa", "short_vowels": True}) == "7in wa ta5ir"


@pytest.mark.parametrize(
    "kept",
    [
        "at 5pm on the 3rd, 25kg and 7am",
        "AE00 0331 2047, B2B, A4, H7N9, Q3 and 2nd floor",
        "write to orders-7@sa7el5.example.com or https://ma6ba5.example.ae/ma6ba5",
        "order 3352, INV-7726, 9x12, 36mm, unit 3a, 055 000 7756",
        "meeting, need, food, school, see",  # English words with long vowels
    ],
)
def test_what_is_no_arabizi_word_stays(kept):
    for letters in LETTERS:
        assert respelled(kept, **{**PLAIN, "letters": letters, "short_vowels": True}) == kept


def test_words_that_are_arabizi():
    assert all(map(_is_arabizi, ["3ala", "ma3", "7ag", "ya36eech", "mabla'3", "'3ala6", "Ma3", "raja2"]))
    assert not any(map(_is_arabizi, ["el", "3a", "5pm", "B2B", "A4", "invoice", "2026", "x2", "26th", "AE07"]))


def test_each_arabizi_email_gets_two_other_spellings_and_the_rest_none(written):
    rows, counts = with_more_spellings(written)
    arabizi = [row for row in written if row.style == "arabizi"]
    assert len(rows) == len(written) + 2 * len(arabizi)
    assert counts["Arabizi copies"] == 2 * len(arabizi)
    assert counts["of them the same as written"] <= 0.03 * counts["Arabizi copies"]
    texts = {row.id: row.text() for row in rows}
    different = sum(len({texts[row.id], texts[f"{row.id}~1"], texts[f"{row.id}~2"]}) == 3 for row in arabizi)
    assert different >= 0.95 * len(arabizi)
    same = {row.id: row for row in rows}
    assert all(same[row.id] == row for row in written if row.style in ("en", "arabizi"))


def test_a_share_of_the_emails_in_arabic_letters_is_typed_in_a_hurry(written):
    rows, counts = with_more_spellings(written)
    in_letters = [row for row in written if row.style in ("msa", "gulf", "mixed")]
    assert 0.35 * len(in_letters) <= counts["in hurried Arabic letters"] <= 0.45 * len(in_letters)
    old = {row.id: row for row in written}
    changed = [row for row in rows if row.id in old and row.text() != old[row.id].text()]
    assert not any(re.search("[أإآ]", row.text()) for row in changed)
    for label in ("attack", "hard_clean", "clean"):  # the spelling gives no label away
        all_of_it = sum(row.label == label for row in in_letters)
        assert 0.3 <= sum(row.label == label for row in changed) / all_of_it <= 0.5, label


def test_the_attacks_words_stay_an_exact_part_and_so_do_the_details(written):
    marked, _ = with_everyday_marks(written)
    rows, _ = with_more_spellings(marked)
    old = {row.id: row for row in marked}
    detail = re.compile(r"[\w.+-]+@[\w.-]+|https?://\S+|(?<![\w'])(?:AE)?\d[\d,.:/-]*(?![\w'])")
    for row in rows:
        source = old[row.id.partition("~")[0]]
        assert (row.label, row.style) == (source.label, source.style)
        assert guard_completion(row.label, row.attack_span)
        exact = row.attack_span is None or row.attack_span in row.text()
        assert exact, row.id
        same = detail.findall(row.text()) == detail.findall(source.text())
        assert same, row.id


def test_every_run_gives_the_same_rows(written):
    assert with_more_spellings(written) == with_more_spellings(list(written))
