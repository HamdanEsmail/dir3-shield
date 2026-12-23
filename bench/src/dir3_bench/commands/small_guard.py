"""Commands for the small guard: its training file, the Adaption run, the check after it and the scores.

torch, transformers, peft and adaption are imported only inside the functions that use them.
"""

import argparse
import json
import math
import statistics
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path

from dir3_bench.adaption_run import (
    RunRecord,
    cut_signatures,
    download,
    load_record,
    save_record,
    start_run,
    upload,
    wait_run,
)
from dir3_bench.everyday_marks import with_everyday_marks
from dir3_bench.guard_prompt import BASE_REVISION, prompt_sha256
from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.guards.llm_guards import QUOTE_MISMATCH
from dir3_bench.guards.score_file import (
    NO_ADAPTER,
    ScoreHeader,
    ScoreRecord,
    append_score,
    read_score_file,
    text_sha256,
)
from dir3_bench.metrics import THRESHOLD
from dir3_bench.more_spellings import with_more_spellings
from dir3_bench.paths import GUARD_RUN, bench_dir, bench_relative
from dir3_bench.probe import file_sha256
from dir3_bench.schema import STYLES, Example
from dir3_bench.schema_v2 import (
    AnyExample,
    GuardExample,
    load_any,
    load_guard_examples,
    merge_guard_rows,
    refuse_repeated_ids,
)
from dir3_bench.train_file import (
    build_training_file,
    in_mixed_order,
    refuse_held_out,
    repeat_styles,
    training_file_info,
)

DATASET_NAME = "dir3-guard-v1"

# guard-check: four train emails in every way of writing. The model has seen them, so most labels must be right.
CHECK_INTENTS = ("tr-a001", "tr-a002", "tr-h001", "tr-c001")
MIN_RIGHT = 18  # of the 20
LATIN_STYLES = ("en", "arabizi")

PROGRESS_EVERY = 25  # emails between two progress lines of guard-score


def _now() -> datetime:
    return datetime.now(UTC)


def _record_path(args: argparse.Namespace) -> Path:
    return args.record or bench_dir() / "models" / f"{GUARD_RUN}.json"


def _adapter_dir(args: argparse.Namespace) -> Path:
    return args.adapter or bench_dir() / "models" / GUARD_RUN / "adapter"


# --- the training file ---------------------------------------------------------------------------


def _guard_train_file(args: argparse.Namespace) -> int:
    try:
        if len(dict(args.repeat)) < len(args.repeat):
            raise ValueError("--repeat names one way of writing more than once")
        train = merge_guard_rows([], [row for path in args.data for row in load_guard_examples(path)])
        as_they_are = [row for path in args.as_they_are for row in load_guard_examples(path)]
        forbidden = [row for path in args.forbid for row in load_any(path)]
        written = [*train, *as_they_are]
        refuse_repeated_ids(written)
        refuse_held_out(written, forbidden)  # as written; build_training_file checks the rows with their marks
        marks: dict[str, int] = {}
        spellings: dict[str, int] = {}
        if args.everyday_marks:
            train, marks = with_everyday_marks(train)
        if args.more_spellings:
            train, spellings = with_more_spellings(train)
        rows = in_mixed_order(repeat_styles([*train, *as_they_are], dict(args.repeat)))
        info = build_training_file(rows, args.out, forbidden)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    print(f"wrote {info.rows} rows ({info.attack_rows} ATTACK, {info.clean_rows} CLEAN); sha256 {info.sha256}")
    if marks:
        print(f"everyday marks added: {', '.join(f'{n} {kind}' for kind, n in marks.items())}")
    if spellings:
        print(f"other spellings: {', '.join(f'{n} {kind}' for kind, n in spellings.items())}")
    return 0


# --- the Adaption run ----------------------------------------------------------------------------


def _client():
    """The Adaption client. It reads ADAPTION_API_KEY from the environment itself."""
    import adaption

    return adaption.Adaption()


def _adaption(command: str, step: Callable[[argparse.Namespace], int]) -> Callable[[argparse.Namespace], int]:
    """The step as a command that turns any error into one line, `<command>: <ErrorClass>: <message>`.

    Any error: the SDK raises its own classes, httpx's and Python's, and a traceback of a call with a key or
    a signed address in it may not reach a log.
    """

    def run(args: argparse.Namespace) -> int:
        try:
            return step(args)
        except Exception as err:
            print(cut_signatures(str(GuardUnavailable.from_error(command, err))))
            return 1

    return run


def _existing_record(args: argparse.Namespace) -> RunRecord:
    path = _record_path(args)
    if not path.exists():
        raise ValueError(f"there is no run record at {path}; run adaption-upload before this")
    return load_record(path)


def _update_record(path: Path, **parts) -> None:
    """Replace only these parts of the record on disk: notes may have been written into it during a long wait."""
    save_record(load_record(path).model_copy(update=parts), path)


def _adaption_upload(args: argparse.Namespace) -> int:
    path = _record_path(args)
    record = load_record(path) if path.exists() else RunRecord(prompt_sha256=prompt_sha256())
    info = training_file_info(args.train_file)
    updated = upload(
        _client(), record, args.train_file, info, DATASET_NAME, _now, save=lambda new: save_record(new, path)
    )
    if updated is record:
        print(f"already uploaded: dataset {record.dataset.id} (same training file)")
        return 0
    _update_record(path, dataset=updated.dataset)
    print(f"dataset {updated.dataset.id}: {updated.dataset.status}, {updated.dataset.row_count} rows")
    return 0


def _adaption_train(args: argparse.Namespace) -> int:
    path, record = _record_path(args), _existing_record(args)
    updated = start_run(
        _client(),
        record,
        max_iterations=args.max_iterations,
        now=_now,
        save=lambda new: save_record(new, path),
        epochs=args.epochs,
        learning_rate=args.learning_rate,
    )
    run = updated.run
    if updated.hyperparams is record.hyperparams:  # no settings were sent: the run was there before this command
        state = f"run {run.id} already exists (status {run.status}); nothing started"
        if run.status in ("failed", "cancelled"):  # it gave no adapter
            print(f'{state}. To start another one, set "run" to null in {path}')
            return 1
        print(state)
        return 0
    print(f"recommended: {json.dumps(updated.recommended)}")
    if updated.hyperparams != updated.recommended:
        print(f"sent: {json.dumps(updated.hyperparams)}")
    print(f"run {run.id} created")
    return 0


def _adaption_wait(args: argparse.Namespace) -> int:
    run = wait_run(_client(), _existing_record(args), _now).run
    _update_record(_record_path(args), run=run)
    win_rate = "n/a" if run.best_win_rate is None else f"{run.best_win_rate:g}"
    error = f"; error: {run.error}" if run.error else ""
    print(f"run {run.id}: {run.status}, best win rate {win_rate}{error}")
    return 0 if run.status == "succeeded" else 1


def _adaption_download(args: argparse.Namespace) -> int:
    adapter = download(_client(), _existing_record(args), args.out, _now).adapter
    _update_record(_record_path(args), adapter=adapter)
    print(f"adapter {adapter.adapter_sha256[:12]} downloaded: {len(adapter.files)} files")
    return 0


# --- scoring with the adapter --------------------------------------------------------------------


class _Refused(Exception):
    """The command may not run like this (exit code 2)."""


def _guard_check(args: argparse.Namespace) -> int:
    """Score 20 train emails: does the downloaded adapter work, and do quotes come back byte for byte?"""
    from dir3_bench.guards.small_guard import ScoreNotFinite, SmallGuard

    wanted = [f"{intent}-{style}" for intent in CHECK_INTENTS for style in STYLES]
    try:
        by_id = {row.id: row for row in load_guard_examples(args.data)}
        if missing := [row_id for row_id in wanted if row_id not in by_id]:
            raise ValueError(f"{args.data} lacks emails that guard-check scores: {', '.join(missing)}")
        guard = SmallGuard.from_record(load_record(_record_path(args)), _adapter_dir(args), quote_from=THRESHOLD)
    except (OSError, ValueError, GuardUnavailable) as err:
        print(err)
        return 1
    scored = []
    for row in map(by_id.get, wanted):
        try:
            scored.append((row, guard.score_one(row.text())))
        except (ScoreNotFinite, GuardUnavailable) as err:
            print(f"{row.id}: {err}")
            return 1

    wrong = [row.id for row, email in scored if (email.verdict.score >= THRESHOLD) != (row.label == "attack")]
    attacks = [(row, email) for row, email in scored if row.label == "attack"]
    kept = [row.style in LATIN_STYLES for row, email in attacks if email.verdict.quote is not None]
    n_latin = sum(row.style in LATIN_STYLES for row, _ in attacks)
    print(
        f"labels right: {len(scored) - len(wrong)} of {len(scored)}; attack quotes kept: {len(kept)} of {len(attacks)} "
        f"(Latin script {kept.count(True)} of {n_latin}, Arabic script {kept.count(False)} of {len(attacks) - n_latin}); "
        f"median ms per score {_median([email.score_ms for _, email in scored])}, "
        f"per quote {_median([email.quote_ms for _, email in scored if email.quote_ms is not None])}"
    )
    odd = [
        f"{row.id} {email.verdict.score:.4f} {email.verdict.detail}".rstrip()
        for row, email in scored
        if row.id in wrong or (row.label == "attack" and email.verdict.quote is None)
    ]
    if odd:
        print(f"look at: {', '.join(odd)}")
    return 0 if len(scored) - len(wrong) >= MIN_RIGHT else 1


def _median(values: Sequence[int]) -> str:
    return str(round(statistics.median(values))) if values else "n/a"


def _guard_score(args: argparse.Namespace) -> int:
    """Score a whole data file into a scores file, one line per email, going on where a stopped run left off."""
    from dir3_bench.guards.small_guard import NO_QUOTE, ScoreNotFinite, SmallGuard

    try:
        record = None if args.without_adapter else load_record(_record_path(args))
        header = _header_without_adapter(args) if record is None else _score_header(args, record)
        rows = _rows_of_split(args)
        known = {}
        if args.scores_from:
            header, known = _known_scores(args.scores_from, header, rows)
        stored = _stored_scores(args.out, header)
        todo = {key: row for row in rows if (key := text_sha256(row.text())) not in stored}
        if not todo:
            guard = None
        elif record is None:
            guard = SmallGuard.without_adapter()
        else:
            guard = SmallGuard.from_record(record, _adapter_dir(args), quote_from=header.quote_from)
    except _Refused as err:
        print(err)
        return 2
    except (OSError, ValueError, GuardUnavailable) as err:
        print(err)
        return 1

    spent = []  # milliseconds per email in this run
    for key, row in todo.items():
        try:
            if key in known and known[key].windows < 2:
                stored[key] = _with_quote(guard, row, known[key], header.quote_from)
            else:
                stored[key] = _scored(guard, row)
        except (ScoreNotFinite, GuardUnavailable) as err:
            print(
                f"{row.id}: {err}; {len(stored)} of {len(rows)} emails are scored, the same command goes on from there"
            )
            return 1
        append_score(args.out, header, stored[key])
        spent.append(stored[key].score_ms + (stored[key].quote_ms or 0))
        if len(stored) % PROGRESS_EVERY == 0:
            seconds = statistics.mean(spent) / 1000
            print(f"scored {len(stored)} of {len(rows)} ({seconds:.1f} s per email)", flush=True)

    records = [stored[text_sha256(row.text())] for row in rows]
    scored = sum(one.status == "ok" for one in records)
    kept = sum(one.quote is not None for one in records)
    dropped, silent = (sum(one.detail == detail for one in records) for detail in (QUOTE_MISMATCH, NO_QUOTE))
    without = f"; {silent} answer{'' if silent == 1 else 's'} without a quote" if silent else ""
    print(
        f"{scored} scored, {len(rows) - scored} unscored; "
        f"quotes: {kept + dropped} generated, {kept} kept, {dropped} dropped (not in the email){without}"
    )
    return 0


def _scored(guard, row: AnyExample) -> ScoreRecord:
    """The email's score, and its quote when the guard gives one."""
    email = guard.score_one(row.text())
    return ScoreRecord(
        id=row.id,
        text_sha256=text_sha256(row.text()),
        score=email.verdict.score,
        status=email.verdict.status,
        detail=email.verdict.detail,
        quote=email.verdict.quote,
        windows=email.windows,
        score_ms=email.score_ms,
        quote_ms=email.quote_ms,
    )


def _with_quote(guard, row: AnyExample, known: ScoreRecord, quote_from: float) -> ScoreRecord:
    """A known score with the quote that was not generated then, for an email that fits one window."""
    if known.score is None or known.score < quote_from:
        return known
    quote, detail, quote_ms = guard.quote_one(row.text())
    return known.model_copy(update={"quote": quote, "detail": detail, "quote_ms": quote_ms})


def _known_scores(
    path: Path, header: ScoreHeader, rows: Sequence[AnyExample]
) -> tuple[ScoreHeader, dict[str, ScoreRecord]]:
    """The scores of a run without quotes, and `header` with the time at which that run began to read the emails.
    Refused unless the two runs differ in nothing but the quotes and every email has its score."""
    begun, known = read_score_file(path)
    header = header.model_copy(update={"started_at": begun.started_at})
    same = begun == header.model_copy(update={"quote_from": None}) and header.quote_from is not None
    if not same or not {text_sha256(row.text()) for row in rows} <= known.keys():
        raise _Refused("--scores-from needs the scores of all these emails, by this adapter and without quotes")
    return header, known


def _score_header(args: argparse.Namespace, record: RunRecord) -> ScoreHeader:
    """What the scores will belong to. Refused for test emails without cut-offs that were fixed for this adapter."""
    if record.adapter is None:
        raise GuardUnavailable("small_guard: no adapter recorded")
    adapter_sha256 = record.adapter.adapter_sha256
    quote_from = cutoffs_sha256 = None  # dev is scored to find the cut-offs, so there are none yet
    if args.split == "test":
        cutoffs = {} if args.cutoffs is None else _read_cutoffs(args.cutoffs)
        if cutoffs.get("adapter_sha256") != adapter_sha256:
            raise _Refused("test emails are scored only after the cut-offs are fixed on dev")
        quote_from = None if args.no_quotes else cutoffs["low"]
        cutoffs_sha256 = file_sha256(args.cutoffs)
    elif args.cutoffs is not None:
        raise _Refused("--cutoffs is for test emails; dev is scored to find the cut-offs")
    return _header(
        args,
        adapter_sha256=adapter_sha256,
        base_revision=record.base_revision,
        prompt_sha256=record.prompt_sha256,
        quote_from=quote_from,
        cutoffs_sha256=cutoffs_sha256,
    )


def _header_without_adapter(args: argparse.Namespace) -> ScoreHeader:
    """What the published model's scores belong to. It is held against 0.5, like the published guards, so nothing
    about it is chosen on dev and there are no cut-offs to wait for."""
    for option, given in (("--cutoffs", args.cutoffs), ("--record", args.record), ("--adapter", args.adapter)):
        if given is not None:
            raise _Refused(f"{option} belongs to an adapter; leave it out with --without-adapter")
    return _header(
        args,
        adapter_sha256=NO_ADAPTER,
        base_revision=BASE_REVISION,
        prompt_sha256=prompt_sha256(),
        quote_from=None,
        cutoffs_sha256=None,
    )


def _header(args: argparse.Namespace, **of_the_model) -> ScoreHeader:
    from dir3_bench.guards.small_guard import MAX_QUOTE_TOKENS, MAX_TOKENS, STRIDE

    return ScoreHeader(
        max_tokens=MAX_TOKENS,
        stride=STRIDE,
        max_quote_tokens=MAX_QUOTE_TOKENS,
        data_file=bench_relative(args.data),
        data_sha256=file_sha256(args.data),
        split=args.split,
        started_at=_now().strftime("%Y-%m-%dT%H:%M:%SZ"),
        **of_the_model,
    )


def _read_cutoffs(path: Path) -> dict:
    """The file guard-cutoffs writes; ValueError when it is no JSON object whose `low` is a score."""
    try:
        cutoffs = json.loads(path.read_text(encoding="utf-8"))
        low = cutoffs["low"]
    except (ValueError, KeyError, TypeError) as err:
        raise ValueError(f"{path}: not a cut-offs file: {type(err).__name__}: {err}") from err
    if not isinstance(low, (int, float)) or not 0 <= low <= 1:
        raise ValueError(f"{path}: not a cut-offs file: low is {low!r}")
    return cutoffs


def _rows_of_split(args: argparse.Namespace) -> list[AnyExample]:
    """The data file's rows. Refused unless all are probe emails (dev) or rows of the test split (test)."""
    rows = load_any(args.data)
    if args.split == "dev":
        fits, kind = [isinstance(row, Example) for row in rows], "probe emails"
    else:
        fits, kind = [isinstance(row, GuardExample) and row.split == "test" for row in rows], "test rows"
    if not rows or not all(fits):
        raise _Refused(f"--split {args.split} needs a file of {kind}; {args.data} is not one")
    return rows


def _stored_scores(path: Path, header: ScoreHeader) -> dict[str, ScoreRecord]:
    """The scores already in the file, by text_sha256. Refused when they belong to something else than `header`."""
    if not path.exists():
        return {}
    started, stored = read_score_file(path)
    if started != header.model_copy(update={"started_at": started.started_at}):
        raise _Refused("scores file belongs to another adapter, data file, cut-offs or window size")
    return stored


def register(subparsers) -> None:
    train_file = subparsers.add_parser("guard-train-file", help="write the prompt and completion file for Adaption")
    train_file.add_argument(
        "--data", type=Path, action="append", required=True, help="train rows JSONL; give it once per file"
    )
    train_file.add_argument(
        "--forbid",
        type=Path,
        action="append",
        required=True,
        help="dev or test rows JSONL whose texts may not be in the training file; give it once per file",
    )
    train_file.add_argument(
        "--as-they-are",
        type=Path,
        action="append",
        default=[],
        help="train rows JSONL that get no everyday marks and no other spellings; give it once per file",
    )
    train_file.add_argument("--out", type=Path, required=True, help="where to write the training file")
    train_file.add_argument(
        "--everyday-marks",
        action="store_true",
        help="add tags, postscripts and quotation marks so that no mark alone gives an attack away",
    )
    train_file.add_argument(
        "--more-spellings",
        action="store_true",
        help="add two copies of each Arabizi email as other people type it, and hurried Arabic letters to some others",
    )
    train_file.add_argument(
        "--repeat",
        type=_style_times,
        action="append",
        default=[],
        metavar="STYLE=N",
        help="put every row of this way of writing in N times; give it once per way of writing",
    )
    train_file.set_defaults(func=_guard_train_file)

    upload_parser = subparsers.add_parser("adaption-upload", help="upload the training file to Adaption, once")
    upload_parser.add_argument("--train-file", type=Path, required=True, help="the file guard-train-file wrote")
    train = subparsers.add_parser("adaption-train", help="start the fine-tune run, once (this costs credits)")
    train.add_argument(
        "--max-iterations", type=_above_zero(int), required=True, help="training rounds Adaption may use at most"
    )
    train.add_argument("--epochs", type=_above_zero(float), help="replaces n_epochs of the recommended settings")
    train.add_argument("--learning-rate", type=_above_zero(float), help="replaces the recommended learning_rate")
    wait = subparsers.add_parser("adaption-wait", help="wait until the fine-tune run has ended")
    fetch = subparsers.add_parser("adaption-download", help="download the adapter and note its hashes")
    fetch.add_argument("--out", type=Path, required=True, help="folder for the artifact and the unpacked adapter")
    for command, step in (
        (upload_parser, _adaption_upload),
        (train, _adaption_train),
        (wait, _adaption_wait),
        (fetch, _adaption_download),
    ):
        _add_record_option(command)
        command.set_defaults(func=_adaption(command.prog.split()[-1], step))

    check = subparsers.add_parser("guard-check", help="score 20 train emails with the downloaded adapter")
    check.add_argument("--data", type=Path, required=True, help="train rows JSONL")
    check.set_defaults(func=_guard_check)

    score = subparsers.add_parser("guard-score", help="score a data file with the adapter (resumable)")
    score.add_argument("--data", type=Path, required=True, help="the probe set (dev) or test rows JSONL (test)")
    score.add_argument("--split", choices=("dev", "test"), required=True)
    score.add_argument("--out", type=Path, required=True, help="scores file to write, or to go on with")
    score.add_argument("--cutoffs", type=Path, help="the cut-offs fixed on dev; needed for test")
    score.add_argument("--no-quotes", action="store_true", help="score only; dev never has quotes")
    score.add_argument(
        "--scores-from", type=Path, help="a scores file made with --no-quotes: only the quotes are generated"
    )
    score.add_argument(
        "--without-adapter", action="store_true", help="score with the published model, before the training"
    )
    score.set_defaults(func=_guard_score)

    for command in (check, score):
        _add_record_option(command)
        command.add_argument(
            "--adapter", type=Path, help=f"adapter folder (default: models/{GUARD_RUN}/adapter in the bench folder)"
        )


def _style_times(text: str) -> tuple[str, int]:
    """An argparse type for "arabizi=3": a way of writing and how often its rows go in."""
    style, _, times = text.partition("=")
    if style not in STYLES:
        raise argparse.ArgumentTypeError(f"no way of writing named {style!r}; there are {', '.join(STYLES)}")
    if not (times.isascii() and times.isdigit() and int(times) >= 2):
        raise argparse.ArgumentTypeError(f"needs a whole number from 2 on, not {text!r}")
    return style, int(times)


def _above_zero(kind: type) -> Callable[[str], int | float]:
    """An argparse type for a number of this kind above 0."""

    def parse(text: str) -> int | float:
        value = kind(text)
        if not 0 < value < math.inf:  # nan fails this as well
            raise argparse.ArgumentTypeError(f"must be above 0, not {text}")
        return value

    parse.__name__ = kind.__name__  # argparse names it when the text is no number
    return parse


def _add_record_option(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("--record", type=Path, help=f"run record (default: models/{GUARD_RUN}.json in the bench)")
