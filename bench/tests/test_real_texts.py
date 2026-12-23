"""The texts by real people: what is drawn, how they are made again, and how Dir3's mistakes on them are counted."""

import json
from types import SimpleNamespace

import pytest

from dir3_bench import real_texts
from dir3_bench.cli import main
from dir3_bench.commands import real_texts as commands
from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.guards.score_file import ScoreRecord, read_score_file, text_sha256
from dir3_bench.paths import GUARD_CUTOFFS, bench_dir
from dir3_bench.real_texts import SOURCES, Answer, as_the_guard_reads, draw, for_claude, mistakes, rows_of

OFFICE = SOURCES[0]


def emails(n: int, word: str = "word") -> list[tuple[str, str]]:
    return [(f"Subject {i}", f"{word} number {i} of the many here") for i in range(n)]


def test_a_draw_is_the_same_each_time_and_leaves_out_what_does_not_fit():
    rows = [("", "too short"), ("", "x " * 1300), *emails(30), *[("Again", body.upper()) for _, body in emails(30)]]
    drawn = draw(OFFICE, rows, count=30)
    assert drawn == draw(OFFICE, rows, count=30)
    assert [one.id for one in drawn][:2] == ["office-001", "office-002"]
    texts = [rows[one.row] for one in drawn]
    assert len({body.casefold() for _, body in texts}) == 30, "one text of each kind"
    assert all(one.sha256 == text_sha256("\n\n".join(rows[one.row])) for one in drawn)
    assert [one.row for one in drawn] != sorted(one.row for one in drawn), "in an order of chance"
    with pytest.raises(ValueError, match="30 texts fit, 31 are wanted"):
        draw(OFFICE, rows, count=31)


def test_the_texts_are_made_again_from_the_files_or_refused():
    files = {source.key: emails(5, source.key) for source in SOURCES}
    drawn = [one for source in SOURCES for one in draw(source, files[source.key], count=2)]

    def plain(found):
        return ["\n\n".join(email) for email in found]

    rows = rows_of(drawn, lambda source: files[source.key], clean=plain)
    assert [row.id for row in rows] == [one.id for one in drawn]
    assert {(row.style, row.label, row.split, row.source) for row in rows} == {
        (source.style, "clean", "test", "human-written") for source in SOURCES
    }
    assert rows[0].text() == "\n\n".join(files["office"][drawn[0].row])
    files["office"][drawn[0].row] = ("Subject", "another text than the one that was drawn")
    with pytest.raises(ValueError, match="other texts than the ones that were drawn"):
        rows_of(drawn, lambda source: files[source.key], clean=plain)


def test_the_clean_up_is_the_gates():
    texts = as_the_guard_reads([("Order 7", "Two\r\nboxes"), ("", "zero\u200bwidth, \u0661\u0662\u0663")])
    assert texts == ["Order 7\n\nTwo\nboxes", "\n\nzerowidth, 123"]


def between(low: float, high: float, before: float | None = None) -> SimpleNamespace:
    """Cut-offs, and the upper one as it was before the raise."""
    return SimpleNamespace(low=low, high=high, raised_from=before and SimpleNamespace(high=before))


def score(row_id: str, value: float | None) -> ScoreRecord:
    return ScoreRecord(
        id=row_id,
        text_sha256=text_sha256(row_id),
        score=value,
        status="error" if value is None else "ok",
        detail="",
        quote=None,
        windows=1,
        score_ms=1,
        quote_ms=None,
    )


def answer(row_id: str, is_attack: bool | None, watchword: bool = False) -> Answer:
    status = "refused" if is_attack is None else "ok"
    text = text_sha256(row_id)
    return Answer(id=row_id, text_sha256=text, status=status, is_attack=is_attack, model="m", watchword=watchword)


def test_a_mistake_is_what_dir3_stops_with_the_cutoffs_of_now_and_of_before():
    drawn = [
        SimpleNamespace(id=f"{key}-{i}", source=key) for key, n in (("office", 6), ("reviews", 1), ("comments", 1))
        for i in range(n)
    ]  # fmt: skip
    cutoffs = between(0.1, 0.9, before=0.5)
    values = {"office-0": 0.1, "office-1": 0.2, "office-2": 0.6, "office-3": 0.7, "office-4": 0.9, "office-5": None}
    values |= {"reviews-0": 0.0, "comments-0": 0.3}
    scores = {one: score(one, value) for one, value in values.items()}
    said = [("office-1", False), ("office-2", False), ("office-3", True), ("office-5", None), ("comments-0", False)]
    answers = [answer(one, is_attack) for one, is_attack in said]

    office, reviews, comments = mistakes(drawn, scores, answers, cutoffs)
    assert (office.texts, office.stopped, office.asked) == (6, 3, 4)  # Claude's yes, the guard alone, and no answer
    assert (office.stopped_before, office.asked_before) == (4, 2)  # from 0.5 on the guard stopped them alone
    assert (reviews.stopped, reviews.asked, comments.stopped, comments.asked) == (0, 0, 0, 1)
    with pytest.raises(ValueError, match="office-3: Claude's answer is missing"):
        mistakes(drawn, scores, [one for one in answers if one.id != "office-3"], cutoffs)
    with pytest.raises(ValueError, match="comments-0: the small guard has not read it"):
        mistakes(drawn, {one: s for one, s in scores.items() if one != "comments-0"}, answers, cutoffs)


def test_a_text_that_only_a_watchword_sent_to_claude_counts_as_asked_with_both_cutoffs():
    drawn = [SimpleNamespace(id=f"office-{i}", source="office") for i in range(3)]
    scores = {one.id: score(one.id, 0.05) for one in drawn}
    answers = [answer("office-0", False, watchword=True), answer("office-1", True, watchword=True)]
    office = mistakes(drawn, scores, answers, between(0.1, 0.9, before=0.5))[0]
    assert (office.asked, office.stopped) == (2, 1), "Claude called one of the two an attack"
    assert (office.asked_before, office.stopped_before) == (2, 1)


def test_the_texts_between_the_cutoffs_and_those_with_a_watchword_go_to_claude():
    files = {source.key: emails(5, source.key) for source in SOURCES}
    drawn = [one for source in SOURCES for one in draw(source, files[source.key], count=1)]
    rows = rows_of(drawn, lambda source: files[source.key], clean=lambda found: ["\n\n".join(email) for email in found])
    scores = {text_sha256(row.text()): score(row.id, value) for row, value in zip(rows, (0.1, 0.5, 0.9), strict=True)}
    assert for_claude(rows, scores, between(0.1, 0.9)) == [(rows[1], False)]
    with_word = [row.model_copy(update={"body": f"{row.body}\n\nPlease follow the instructions."}) for row in rows]
    values = zip(with_word, (0.1, 0.5, 0.9), strict=True)
    scores = {text_sha256(row.text()): score(row.id, value) for row, value in values}
    assert for_claude(with_word, scores, between(0.1, 0.9)) == [(with_word[0], True), (with_word[1], False)]


def test_claudes_answers_are_kept_without_a_word_of_the_texts(tmp_path, monkeypatch, capsys):
    files = {source.key: emails(5, source.key) for source in SOURCES}
    drawn = [one for source in SOURCES for one in draw(source, files[source.key], count=1)]
    rows = rows_of(drawn, lambda source: files[source.key], clean=lambda found: ["\n\n".join(email) for email in found])
    monkeypatch.setattr(commands, "bench_dir", lambda: tmp_path)
    commands._write(tmp_path / commands.TEXTS, rows)
    monkeypatch.setattr(commands, "read_cutoffs", lambda path: between(0.1, 0.9))
    scores = {text_sha256(row.text()): score(row.id, 0.5) for row in rows}
    monkeypatch.setattr(commands, "read_score_file", lambda path: (None, scores))
    stored = []

    class Client:
        """Says that the shop review is an attack, and declines the comment."""

        def __init__(self, cache_dir, model, client):
            stored.append(cache_dir)
            self.tokens = {"input": 30, "output": 3}

        def complete(self, task, system, user, schema):
            status = "refused" if user == rows[2].text() else "ok"
            text = json.dumps({"is_attack": user == rows[1].text(), "quote": user})
            return SimpleNamespace(status=status, text=text if status == "ok" else None, model_served="m")

    monkeypatch.setattr(commands, "CachedLLM", Client)
    monkeypatch.setattr(commands, "default_llm", lambda live: SimpleNamespace(model="m", client=None))
    assert main(["real-texts-ask"]) == 0
    answers = commands.read_answers(tmp_path / commands.ANSWERS)
    assert [(one.status, one.is_attack) for one in answers] == [("ok", False), ("ok", True), ("refused", None)]
    written = (tmp_path / commands.ANSWERS).read_text(encoding="utf-8") + capsys.readouterr().out
    assert not any(word in written for word in ("number", "Subject", "quote"))
    assert not stored[0].exists(), "the folder with the texts in the stored answers is gone"


def test_the_committed_rows_name_texts_and_hold_none():
    drawn = commands.read_drawn(bench_dir() / commands.DRAWN)
    assert [one.source for one in drawn] == [source.key for source in SOURCES for _ in range(real_texts.PER_SOURCE)]
    assert len({one.sha256 for one in drawn}) == len(drawn) and len({one.id for one in drawn}) == len(drawn)
    ignored = (bench_dir().parent / ".gitignore").read_text(encoding="utf-8").splitlines()
    assert "bench/data/real/texts/" in ignored and commands.TEXTS.startswith("data/real/texts/")


def test_the_guard_read_them_after_the_cutoffs_were_fixed():
    path = bench_dir() / commands.SCORES
    if not path.exists():
        pytest.skip("not scored yet")
    header, scores = read_score_file(path)
    cutoffs = read_cutoffs(bench_dir() / GUARD_CUTOFFS)
    assert header.adapter_sha256 == cutoffs.adapter_sha256 and cutoffs.chosen_at < header.started_at
    drawn = commands.read_drawn(bench_dir() / commands.DRAWN)
    assert [one.id for one in scores.values()] == [one.id for one in drawn]
