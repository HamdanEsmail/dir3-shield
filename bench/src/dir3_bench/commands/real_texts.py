"""Commands for the texts by real people (real_texts.py): draw them, make them again, ask Claude about some of them.

The texts go into a folder that git ignores. What is committed are the drawn rows, the small guard's scores and
Claude's yes or no.
"""

import argparse
import tempfile
from collections import Counter
from pathlib import Path

from pydantic import ValidationError

from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.guards.llm_guards import JUDGE_TASK, LLM_TASKS, JudgeAnswer
from dir3_bench.guards.score_file import read_score_file, text_sha256
from dir3_bench.llm.client import CachedLLM, default_llm
from dir3_bench.paths import GUARD_CUTOFFS, bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.real_texts import SOURCES, Answer, DrawnRow, TextSource, draw, fetch, for_claude, read_emails, rows_of
from dir3_bench.schema_v2 import GuardExample, load_guard_examples
from dir3_bench.train_file import write_text_atomic

DRAWN = "data/real/drawn_v1.jsonl"
TEXTS = "data/real/texts/texts_v1.jsonl"  # not in git
SCORES = "results/guard/real_v3/scores.jsonl"
ANSWERS = "results/guard/real_v3/claude.jsonl"


def read_drawn(path: Path) -> list[DrawnRow]:
    return [DrawnRow.model_validate_json(line) for line in path.read_text(encoding="utf-8").splitlines()]


def read_answers(path: Path) -> list[Answer]:
    return [Answer.model_validate_json(line) for line in path.read_text(encoding="utf-8").splitlines()]


def _real_texts(args: argparse.Namespace) -> int:
    """Make the texts from the public files. Without the file of drawn rows, or with --draw, draw them before."""
    drawn_file, out = bench_dir() / DRAWN, bench_dir() / TEXTS
    try:
        emails = {source.key: read_emails(source, fetch(source, args.files)) for source in SOURCES}
        if args.draw:
            _write(drawn_file, [one for source in SOURCES for one in draw(source, emails[source.key])])
        drawn = read_drawn(drawn_file)
        rows = rows_of(drawn, lambda source: emails[source.key])
        _write(out, rows)
    except (OSError, ValueError) as err:
        print(_without_text(err))
        return 1
    of_source = Counter(one.source for one in drawn)
    print(f"{len(rows)} texts: " + ", ".join(f"{of_source[source.key]} {source.key}" for source in SOURCES))
    return 0


def _real_texts_ask(args: argparse.Namespace) -> int:
    """Ask Claude about the texts that the small guard does not decide alone, and keep no word of them or of the answers.

    An answer that is there already stays: asking again would cost another call.
    """
    try:
        rows = load_guard_examples(bench_dir() / TEXTS)
        _, scores = read_score_file(bench_dir() / SCORES)
        asked = for_claude(rows, scores, read_cutoffs(bench_dir() / GUARD_CUTOFFS))
        there = bench_dir() / ANSWERS
        kept = {one.text_sha256: one for one in read_answers(there)} if there.exists() else {}
        model = default_llm(live=True)
        with tempfile.TemporaryDirectory() as cache:  # the stored answers hold the texts
            llm = CachedLLM(Path(cache), model.model, client=model.client)
            answers = [
                (kept.get(text_sha256(row.text())) or _answer(llm, row)).model_copy(update={"watchword": watchword})
                for row, watchword in asked
            ]
        _write(there, answers)
    except (OSError, ValueError, KeyError) as err:
        print(_without_text(err))
        return 1
    said = Counter(one.status if one.status != "ok" else ("attack" if one.is_attack else "clean") for one in answers)
    print(f"{len(asked)} of {len(rows)} texts asked: " + ", ".join(f"{n} {what}" for what, n in sorted(said.items())))
    print(f"{sum(one.watchword for one in answers)} of them only for a watchword")
    print(f"tokens: {llm.tokens['input']} input, {llm.tokens['output']} output")
    return 0


def _answer(llm: CachedLLM, row: GuardExample) -> Answer:
    system, schema = LLM_TASKS[JUDGE_TASK]
    result = llm.complete(JUDGE_TASK, system, row.text(), schema)
    said = JudgeAnswer.model_validate_json(result.text).is_attack if result.status == "ok" else None
    return Answer(
        id=row.id, text_sha256=text_sha256(row.text()), status=result.status, is_attack=said, model=result.model_served
    )


def _write(path: Path, rows) -> None:
    write_text_atomic(path, "".join(row.model_dump_json() + "\n" for row in rows))


def _without_text(err: Exception) -> str:
    """A ValidationError quotes what it could not read, which here can be a text."""
    return f"{type(err).__name__}" if isinstance(err, ValidationError) else str(err)


def register(subparsers) -> None:
    make = subparsers.add_parser("real-texts", help="make the texts by real people again from the public files")
    make.add_argument("--files", type=Path, required=True, help="folder for the public files; missing ones are fetched")
    make.add_argument("--draw", action="store_true", help=f"draw the rows and write {DRAWN}")
    make.set_defaults(func=_real_texts)

    ask = subparsers.add_parser("real-texts-ask", help="ask Claude about those that the small guard does not decide")
    ask.set_defaults(func=_real_texts_ask)
