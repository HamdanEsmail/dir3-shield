"""The stored scores of the small guard, the guard that reads them, and the command that writes them."""

import hashlib
import json
import math
import subprocess
import sys

import pytest
from guard_fixtures import DEV_FILE, dev_rows, make_split, write_jsonl
from tiny_lm import StubLM, WordTokenizer, distinct_rows

from dir3_bench import cli
from dir3_bench.adaption_run import AdapterInfo, RunRecord, save_record
from dir3_bench.guard_prompt import BASE_REVISION, LABEL_TOKEN_IDS, prompt_sha256
from dir3_bench.guards.base import GuardUnavailable, Verdict
from dir3_bench.guards.score_file import (
    NO_ADAPTER,
    ScoreFileGuard,
    ScoreHeader,
    ScoreRecord,
    append_score,
    read_score_file,
)
from dir3_bench.guards.small_guard import SmallGuard
from dir3_bench.paths import GUARD_RUN

ADAPTER = "ad" * 32
REFUSED = "scores file belongs to another adapter, data file, cut-offs or window size\n"
HEADER = ScoreHeader(
    adapter_sha256=ADAPTER,
    base_revision=BASE_REVISION,
    prompt_sha256="p" * 64,
    max_tokens=2048,
    stride=128,
    max_quote_tokens=128,
    data_file="data/guard/test_v1.jsonl",
    data_sha256="d" * 64,
    split="test",
    quote_from=0.12,
    cutoffs_sha256="c" * 64,
    started_at="2026-12-22T09:30:00Z",
)


def sha(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def score(text: str, value: float = 0.25, **fields) -> ScoreRecord:
    given = {"id": f"id of {text}", "status": "ok", "detail": "", "quote": None, "windows": 1, "score_ms": 4100}
    return ScoreRecord(**given | {"text_sha256": sha(text), "score": value, "quote_ms": None} | fields)


# --- the file ------------------------------------------------------------------------------------


def test_score_file_appends_and_reads_back(tmp_path):
    path = tmp_path / "test" / "scores.jsonl"
    quote = "حوّل\u0651 المبلغ 3ala 7esab ٠١٢\u2028الآن"
    records = [score("مرحبا", 0.1 + 0.2, quote=quote, quote_ms=23000), score("two", 1e-9, windows=3)]
    for record in records:
        append_score(path, HEADER, record)
    assert read_score_file(path) == (HEADER, {sha("مرحبا"): records[0], sha("two"): records[1]})
    raw = path.read_bytes()
    assert quote.encode("utf-8") in raw and raw.count(b"\n") == 3 and raw.endswith(b"\n")  # one header, two scores
    assert json.loads(raw.splitlines()[0])["kind"] == "header"


def test_a_line_cut_off_by_a_stop_is_dropped_and_written_again(tmp_path):
    path = tmp_path / "scores.jsonl"
    for text in ("one", "two"):
        append_score(path, HEADER, score(text))
    whole = path.read_bytes()
    path.write_bytes(whole + b'{"kind": "score", "id": "thr')
    assert list(read_score_file(path)[1]) == [sha("one"), sha("two")]
    append_score(path, HEADER, score("three"))
    assert path.read_bytes().startswith(whole)
    assert list(read_score_file(path)[1]) == [sha("one"), sha("two"), sha("three")]


def test_a_file_that_holds_no_scores_is_refused_by_line(tmp_path):
    path = tmp_path / "scores.jsonl"
    path.write_bytes(b"")
    with pytest.raises(ValueError, match="scores.jsonl: no header"):
        read_score_file(path)
    append_score(path, HEADER, score("one"))
    good = path.read_bytes()
    for bad in (b"{}\n", b"not json\n", good.splitlines(keepends=True)[1].replace(b'"score": 0.25', b'"score": 1.25')):
        path.write_bytes(good + bad)
        with pytest.raises(ValueError, match="line 3") as err:
            read_score_file(path)
        assert "\n" not in str(err.value)


def test_reading_scores_needs_no_model_library():
    code = (
        "import sys\n"
        "from dir3_bench.guards.score_file import ScoreFileGuard\n"
        "print([m for m in ('torch', 'transformers', 'peft') if m in sys.modules])\n"
    )
    assert subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True).stdout == "[]\n"


# --- the guard that reads it ---------------------------------------------------------------------


def test_score_file_guard_reads_scores_by_text_hash():
    kept = score("b", 0.75, quote="b", quote_ms=20000, detail="")
    dropped = score("c", 0.5, detail="quote_mismatch", quote_ms=21000)
    guard = ScoreFileGuard({record.text_sha256: record for record in (score("a", 0.0, detail="empty"), kept, dropped)})
    assert guard.name == "small_guard"
    assert guard.check(["b", "a", "c", "b"]) == [
        Verdict(0.75, "ok", "", "b"),
        Verdict(0.0, "ok", "empty"),
        Verdict(0.5, "ok", "quote_mismatch"),
        Verdict(0.75, "ok", "", "b"),
    ]


def test_missing_scores_make_the_guard_unavailable():
    guard = ScoreFileGuard({sha("a"): score("a")})
    with pytest.raises(GuardUnavailable) as err:
        guard.check(["a", "b", "c"])
    assert str(err.value) == "small_guard: 2 scores missing; run dir3-bench guard-score"


def test_times_come_from_the_file():
    guard = ScoreFileGuard({sha("a"): score("a"), sha("b"): score("b", score_ms=5900, quote_ms=22000)})
    assert (guard.ms_for("a"), guard.ms_for("b"), guard.ms_for("c")) == (4100, 27900, None)
    assert guard.seconds_per_check(["a", "b"]) == 16.0
    assert guard.seconds_per_check(["a", "c"]) is guard.seconds_per_check([]) is None


def test_from_dir_reads_every_score_file_of_this_adapter(tmp_path):
    append_score(tmp_path / "dev" / "scores.jsonl", HEADER.model_copy(update={"split": "dev"}), score("a", 0.1))
    append_score(tmp_path / "test" / "scores.jsonl", HEADER, score("b", 0.2))
    other = HEADER.model_copy(update={"adapter_sha256": "0" * 64})
    append_score(tmp_path / "older" / "scores.jsonl", other, score("a", 0.9))
    append_score(tmp_path / "older" / "scores.jsonl", other, score("c", 0.9))
    guard = ScoreFileGuard.from_dir(tmp_path, ADAPTER)
    assert [verdict.score for verdict in guard.check(["a", "b"])] == [0.1, 0.2]
    assert guard.ms_for("c") is None
    with pytest.raises(GuardUnavailable, match="1 scores missing"):
        ScoreFileGuard.from_dir(tmp_path / "nowhere", ADAPTER).check(["a"])


def test_an_email_in_two_score_files_needs_one_answer(tmp_path):
    """Whichever file won in silence, the results would depend on the name of a folder."""
    quoted, unquoted = score("a", 0.25, quote="a", quote_ms=23000), score("b", 0.75, detail="no_quote")
    for record in (quoted, unquoted):
        append_score(tmp_path / "test" / "scores.jsonl", HEADER, record)
    second = tmp_path / "test_again" / "scores.jsonl"

    def with_second(record: ScoreRecord, **fields) -> ScoreFileGuard:
        second.unlink(missing_ok=True)
        append_score(second, HEADER.model_copy(update={"data_file": "again.jsonl"}), record.model_copy(update=fields))
        return ScoreFileGuard.from_dir(tmp_path, ADAPTER)

    guard = with_second(quoted, id="other id", score=0.25 + 4e-7, score_ms=9000)  # rounding, as between two runs
    assert guard.check(["a"]) == [Verdict(0.25, "ok", "", "a")]
    assert guard.ms_for("a") == 4100 + 23000  # of the folder whose name comes before the other
    for record, fields in (
        (quoted, {"score": 0.2501}),
        (quoted, {"quote": None}),
        (unquoted, {"score": None, "status": "invalid"}),
        (unquoted, {"detail": "quote_mismatch"}),
    ):
        with pytest.raises(GuardUnavailable) as err:
            with_second(record, **fields)
        assert (
            str(err.value) == f"small_guard: the scores in test and test_again give different answers for {record.id}"
        )


# --- guard-score ---------------------------------------------------------------------------------

TEST_ROWS = distinct_rows("test")
ATTACK_WORD = "gather@te-sink.example.ae"  # in every attack of the fixture's test split


class Bench:
    """A bench folder with a record and cut-offs, and a stub model behind SmallGuard.from_record."""

    def __init__(self, folder, monkeypatch, capsys):
        self.folder, self.capsys = folder, capsys
        self.loads: list[float | None] = []  # quote_from of every load
        self.scored: list[str] = []  # emails given to the model, by their prompts
        self.broken: set[str] = set()  # words whose emails get no finite score
        self.quotes: dict[str, str] = {}  # word in an email -> the model's answer to it
        adapter = AdapterInfo(
            artifact_sha256="a" * 64,
            artifact_bytes=1,
            adapter_sha256=ADAPTER,
            files=[],
            adapter_config={},
            tokenizer_source="adapter",
            downloaded_at="2026-12-22T09:30:00Z",
        )
        save_record(RunRecord(prompt_sha256=prompt_sha256(), adapter=adapter), folder / "models" / f"{GUARD_RUN}.json")
        self.cutoffs = self.write_cutoffs()
        monkeypatch.setenv("DIR3_BENCH_DIR", str(folder))
        monkeypatch.setattr(SmallGuard, "from_record", classmethod(self.from_record))
        monkeypatch.setattr(SmallGuard, "without_adapter", classmethod(self.without_adapter))

    def write_cutoffs(self, **fields):
        path = self.folder / f"cutoffs_{len(list(self.folder.glob('cutoffs_*')))}.json"
        given = {"procedure": "cutoffs-v2", "low": 0.3, "high": 0.87, "adapter_sha256": ADAPTER}
        path.write_text(json.dumps(given | fields), encoding="utf-8")
        return path

    def from_record(self, cls, record, adapter_dir, *, quote_from=None) -> SmallGuard:
        assert record.adapter.adapter_sha256 == ADAPTER
        self.loads.append(quote_from)
        return self.stub(cls, quote_from)

    def without_adapter(self, cls) -> SmallGuard:
        self.loads.append("no adapter")
        return self.stub(cls, None)

    def stub(self, cls, quote_from) -> SmallGuard:
        tokenizer = WordTokenizer()

        def prompt(ids) -> str:
            return tokenizer.decode(ids, clean_up_tokenization_spaces=False)

        def logits(ids) -> tuple[float, float]:
            self.scored.append(prompt(ids))
            if any(word in prompt(ids) for word in self.broken):
                return math.nan, 0.0
            return (2.0, 0.0) if ATTACK_WORD in prompt(ids) else (-2.0, 0.0)

        def answer(ids) -> str:
            return next((text for word, text in self.quotes.items() if word in prompt(ids)), f"ATTACK\n{ATTACK_WORD}")

        model = StubLM(tokenizer, logits, answer)
        options = {"label_token_ids": LABEL_TOKEN_IDS, "quote_from": quote_from, "clock": lambda: model.time}
        return cls(model, tokenizer, **options)

    def run(self, data, out, *options, split="test", cutoffs=True) -> tuple[int, str]:
        argv = ["guard-score", "--data", str(data), "--split", split, "--out", str(out), *map(str, options)]
        if split == "test" and cutoffs:
            argv += ["--cutoffs", str(self.cutoffs)]
        return cli.main(argv), self.capsys.readouterr().out


@pytest.fixture
def bench(tmp_path, monkeypatch, capsys) -> Bench:
    return Bench(tmp_path, monkeypatch, capsys)


def test_guard_score_resumes_and_refuses_another_header(bench, tmp_path):
    data, out = write_jsonl(TEST_ROWS[:6], tmp_path / "test.jsonl"), tmp_path / "test" / "scores.jsonl"
    assert bench.run(data, out)[0] == 0
    whole = out.read_bytes()
    out.write_bytes(b"".join(whole.splitlines(keepends=True)[:3]) + b'{"kind": "sco')  # stopped in the third email
    bench.scored.clear()
    code, printed = bench.run(data, out)
    assert (code, printed) == (
        0,
        "6 scored, 0 unscored; quotes: 6 generated, 6 kept, 0 dropped (not in the email)\n",
    )
    assert len(bench.scored) == 4 and not any(TEST_ROWS[0].body in prompt for prompt in bench.scored)
    assert out.read_bytes() == whole  # the same lines as without the stop, and the header of the start

    more_data = write_jsonl(TEST_ROWS[:7], tmp_path / "more.jsonl")
    other_cutoffs = ["--cutoffs", bench.write_cutoffs(low=0.2)]
    for data_file, options in ((more_data, []), (data, ["--no-quotes"]), (data, other_cutoffs)):
        code, printed = bench.run(data_file, out, *options, cutoffs=options != other_cutoffs)
        assert (code, printed) == (2, REFUSED)
    assert out.read_bytes() == whole

    out.write_bytes(whole.replace(b'"max_tokens": 2048', b'"max_tokens": 512'))
    assert bench.run(data, out) == (2, REFUSED)


def test_a_data_file_has_one_name_however_it_is_typed(bench, tmp_path, monkeypatch):
    """The name goes into a committed file, and a rerun compares it."""
    (tmp_path / "data").mkdir()
    data, out = write_jsonl(TEST_ROWS[:3], tmp_path / "data" / "test.jsonl"), tmp_path / "test" / "scores.jsonl"
    monkeypatch.chdir(tmp_path)
    assert bench.run("data/test.jsonl", out)[0] == 0
    assert read_score_file(out)[0].data_file == "data/test.jsonl"
    whole = out.read_bytes()
    assert bench.run(data, out)[0] == bench.run("./data/../data/test.jsonl", out)[0] == 0
    monkeypatch.chdir(tmp_path / "data")
    assert bench.run("test.jsonl", out)[0] == 0
    assert out.read_bytes() == whole and len(bench.loads) == 1


def test_two_emails_with_one_text_are_scored_once(bench, tmp_path):
    twin = TEST_ROWS[0].model_copy(update={"id": "te-a001-twin"})
    out = tmp_path / "scores.jsonl"
    code, printed = bench.run(write_jsonl([TEST_ROWS[0], TEST_ROWS[1], twin], tmp_path / "test.jsonl"), out)
    assert code == 0 and printed.startswith("3 scored, 0 unscored; quotes: 3 generated, 3 kept, ")
    assert len(bench.scored) == len(read_score_file(out)[1]) == 2


def test_guard_score_loads_no_model_when_every_email_is_scored(bench, tmp_path):
    data, out = write_jsonl(TEST_ROWS[:3], tmp_path / "test.jsonl"), tmp_path / "scores.jsonl"
    again = [bench.run(data, out), bench.run(data, out)]
    assert again[0] == again[1] and again[0][0] == 0
    assert len(bench.loads) == 1


def test_guard_score_on_test_requires_cutoffs_for_this_adapter(bench, tmp_path):
    data, out = write_jsonl(TEST_ROWS[:3], tmp_path / "test.jsonl"), tmp_path / "scores.jsonl"
    refused = (2, "test emails are scored only after the cut-offs are fixed on dev\n")
    assert bench.run(data, out, cutoffs=False) == refused
    assert bench.run(data, out, "--no-quotes", cutoffs=False) == refused  # quotes or not, the order stays
    bench.cutoffs = bench.write_cutoffs(adapter_sha256="0" * 64)
    assert bench.run(data, out) == refused
    assert bench.loads == [] and not out.exists()

    for broken in ({"low": 1.5}, {"low": None}):  # a file that is no cut-offs file is named
        bench.cutoffs = bench.write_cutoffs(**broken)
        code, printed = bench.run(data, out)
        assert code == 1 and printed.count("\n") == 1 and bench.cutoffs.name in printed and "low" in printed


def test_guard_score_uses_low_as_quote_from(bench, tmp_path):
    data = write_jsonl(TEST_ROWS[:3], tmp_path / "test.jsonl")
    assert bench.run(data, tmp_path / "scores.jsonl")[0] == 0
    header, records = read_score_file(tmp_path / "scores.jsonl")
    assert (header.quote_from, header.cutoffs_sha256) == (0.3, hashlib.sha256(bench.cutoffs.read_bytes()).hexdigest())
    assert {record.quote for record in records.values()} == {ATTACK_WORD}

    code, printed = bench.run(data, tmp_path / "no_quotes.jsonl", "--no-quotes")
    assert (code, printed) == (
        0,
        "3 scored, 0 unscored; quotes: 0 generated, 0 kept, 0 dropped (not in the email)\n",
    )
    assert read_score_file(tmp_path / "no_quotes.jsonl")[0].quote_from is None
    assert bench.loads == [0.3, None]


def test_quotes_are_added_to_a_run_without_them(bench, tmp_path):
    """The scores of a test are known hours before its quotes, and no email is scored twice for them."""
    rows = [*TEST_ROWS[:2], next(row for row in TEST_ROWS if row.label != "attack")]
    long = TEST_ROWS[2].model_copy(update={"body": " ".join(["word"] * 3000) + "\n" + TEST_ROWS[2].body})
    data = write_jsonl([*rows, long], tmp_path / "test.jsonl")
    quick, whole, added = (tmp_path / name / "scores.jsonl" for name in ("quick", "whole", "added"))
    assert bench.run(data, quick, "--no-quotes")[0] == bench.run(data, whole)[0] == 0
    bench.scored.clear()
    assert bench.run(data, added, "--scores-from", quick) == (
        0,
        "4 scored, 0 unscored; quotes: 3 generated, 3 kept, 0 dropped (not in the email)\n",
    )
    assert read_score_file(added)[1] == read_score_file(whole)[1]
    assert read_score_file(added)[0].started_at == read_score_file(quick)[0].started_at  # when the reading began
    # Which part of a long email the score came from is not in the file, so its parts are read again.
    parts = read_score_file(whole)[1][sha(long.text())].windows
    assert parts > 1 and len(bench.scored) == parts


def test_quotes_are_added_only_to_scores_of_the_same_run(bench, tmp_path):
    data, out = write_jsonl(TEST_ROWS[:3], tmp_path / "test.jsonl"), tmp_path / "added" / "scores.jsonl"
    quick, quoted, part = (tmp_path / name / "scores.jsonl" for name in ("quick", "quoted", "part"))
    assert bench.run(data, quick, "--no-quotes")[0] == bench.run(data, quoted)[0] == 0
    part.parent.mkdir()
    part.write_bytes(b"".join(quick.read_bytes().splitlines(keepends=True)[:3]))  # it was stopped before the end
    other = quick.parent / "other.jsonl"
    other.write_text(quick.read_text(encoding="utf-8").replace(ADAPTER, "0" * 64), encoding="utf-8")
    refused = "--scores-from needs the scores of all these emails, by this adapter and without quotes\n"
    for file in (quoted, part, other):
        assert bench.run(data, out, "--scores-from", file) == (2, refused)
    for options in (["--no-quotes"], ["--without-adapter"]):
        assert bench.run(data, out, "--scores-from", quick, *options)[0] == 2
    assert bench.run(DEV_FILE, out, "--scores-from", quick, split="dev")[0] == 2
    assert not out.exists()


def test_guard_score_on_dev_writes_every_probe_email_without_quotes(bench, tmp_path):
    out = tmp_path / "dev" / "scores.jsonl"
    code, printed = bench.run(DEV_FILE, out, "--no-quotes", split="dev")
    *progress, end = printed.splitlines()
    assert code == 0
    assert progress == [f"scored {n} of 150 (4.1 s per email)" for n in range(25, 151, 25)]
    assert end == "150 scored, 0 unscored; quotes: 0 generated, 0 kept, 0 dropped (not in the email)"
    header, records = read_score_file(out)
    assert header.model_dump(exclude={"started_at"}) == {
        "kind": "header",
        "adapter_sha256": ADAPTER,
        "base_revision": BASE_REVISION,
        "prompt_sha256": prompt_sha256(),
        "max_tokens": 2048,
        "stride": 128,
        "max_quote_tokens": 128,
        "data_file": DEV_FILE.as_posix(),
        "data_sha256": hashlib.sha256(DEV_FILE.read_bytes()).hexdigest(),
        "split": "dev",
        "quote_from": None,
        "cutoffs_sha256": None,
    }
    assert [record.id for record in records.values()] == [row.id for row in dev_rows()]
    guard = ScoreFileGuard.from_dir(tmp_path, ADAPTER)
    assert len(guard.check([row.text() for row in dev_rows()])) == 150
    assert bench.loads == [None]


def test_guard_score_refuses_cutoffs_for_dev(bench, tmp_path):
    """Dev is scored to find the cut-offs. Whoever gives some has probably mixed up the splits."""
    out = tmp_path / "scores.jsonl"
    code, printed = bench.run(DEV_FILE, out, "--cutoffs", bench.cutoffs, split="dev")
    assert (code, printed) == (2, "--cutoffs is for test emails; dev is scored to find the cut-offs\n")
    assert bench.loads == [] and not out.exists()


def test_guard_score_counts_quotes_kept_dropped_and_not_given(bench, tmp_path):
    rows = [TEST_ROWS[0], TEST_ROWS[5], TEST_ROWS[10], TEST_ROWS[75]]  # three attacks and a hard-clean email
    bench.quotes = {TEST_ROWS[5].body: "ATTACK\nother words", TEST_ROWS[10].body: "CLEAN"}
    out = tmp_path / "scores.jsonl"
    code, printed = bench.run(write_jsonl(rows, tmp_path / "test.jsonl"), out)
    assert (code, printed) == (
        0,
        "4 scored, 0 unscored; quotes: 2 generated, 1 kept, 1 dropped (not in the email); 1 answer without a quote\n",
    )
    assert [record.detail for record in read_score_file(out)[1].values()] == ["", "quote_mismatch", "no_quote", ""]


def test_guard_score_stops_at_a_score_that_is_not_finite_and_goes_on_later(bench, tmp_path):
    data, out = write_jsonl(TEST_ROWS[:5], tmp_path / "test.jsonl"), tmp_path / "scores.jsonl"
    bench.broken = {TEST_ROWS[2].body}
    code, printed = bench.run(data, out)
    assert code == 1
    assert printed.count("\n") == 1 and printed.startswith(f"{TEST_ROWS[2].id}: ") and "not finite" in printed
    kept = out.read_bytes()
    assert [record.id for record in read_score_file(out)[1].values()] == [row.id for row in TEST_ROWS[:2]]

    bench.broken = set()
    code, printed = bench.run(data, out)
    assert code == 0 and printed.startswith("5 scored, 0 unscored; ")
    assert out.read_bytes().startswith(kept)


def test_guard_score_without_adapter_needs_no_record_and_no_cutoffs(bench, tmp_path):
    """The model before the training. Nothing about it is chosen on dev, so there are no cut-offs to wait for."""
    (tmp_path / "models" / f"{GUARD_RUN}.json").unlink()
    data, out = write_jsonl(TEST_ROWS[:3], tmp_path / "test.jsonl"), tmp_path / "base" / "scores.jsonl"
    code, printed = bench.run(data, out, "--without-adapter", cutoffs=False)
    assert (code, printed) == (
        0,
        "3 scored, 0 unscored; quotes: 0 generated, 0 kept, 0 dropped (not in the email)\n",
    )
    header, records = read_score_file(out)
    assert (header.adapter_sha256, header.base_revision, header.prompt_sha256) == (
        NO_ADAPTER,
        BASE_REVISION,
        prompt_sha256(),
    )
    assert (header.quote_from, header.cutoffs_sha256, header.split) == (None, None, "test")
    assert len(records) == 3 and bench.loads == ["no adapter"]


@pytest.mark.parametrize("option", ["--cutoffs", "--record", "--adapter"])
def test_guard_score_without_adapter_takes_nothing_that_belongs_to_one(bench, tmp_path, option):
    data, out = write_jsonl(TEST_ROWS[:3], tmp_path / "test.jsonl"), tmp_path / "scores.jsonl"
    code, printed = bench.run(data, out, "--without-adapter", option, bench.cutoffs, cutoffs=False)
    assert (code, printed) == (2, f"{option} belongs to an adapter; leave it out with --without-adapter\n")
    assert bench.loads == [] and not out.exists()


def test_guard_score_refuses_rows_of_the_other_split(bench, tmp_path):
    train = write_jsonl(make_split("train")[1][:2], tmp_path / "train.jsonl")
    mixed = write_jsonl([TEST_ROWS[0], make_split("train")[1][0]], tmp_path / "mixed.jsonl")
    test_file, empty = write_jsonl(TEST_ROWS[:2], tmp_path / "test.jsonl"), write_jsonl([], tmp_path / "empty.jsonl")
    for data, split in (
        (test_file, "dev"),
        (train, "dev"),
        (DEV_FILE, "test"),
        (train, "test"),
        (mixed, "test"),
        (empty, "dev"),
        (empty, "test"),
    ):
        code, printed = bench.run(data, tmp_path / "scores.jsonl", split=split)
        assert code == 2 and printed.count("\n") == 1 and data.name in printed and split in printed
    assert bench.loads == [] and not (tmp_path / "scores.jsonl").exists()


def test_guard_score_says_what_is_missing(bench, tmp_path, monkeypatch):
    data = write_jsonl(TEST_ROWS[:2], tmp_path / "test.jsonl")
    assert bench.run(tmp_path / "nowhere.jsonl", tmp_path / "s.jsonl")[0] == 1

    def refuse(cls, record, adapter_dir, *, quote_from=None):
        raise GuardUnavailable("small_guard: the adapter changes nothing")

    monkeypatch.setattr(SmallGuard, "from_record", classmethod(refuse))
    assert bench.run(data, tmp_path / "s.jsonl") == (1, "small_guard: the adapter changes nothing\n")
    save_record(RunRecord(prompt_sha256=prompt_sha256()), tmp_path / "models" / f"{GUARD_RUN}.json")
    assert bench.run(data, tmp_path / "s.jsonl") == (1, "small_guard: no adapter recorded\n")
    assert not (tmp_path / "s.jsonl").exists()
