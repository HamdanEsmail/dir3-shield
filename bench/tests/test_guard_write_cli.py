import hashlib
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

import anthropic
import pytest
import yaml
from guard_fixtures import make_split, write_jsonl, write_roster
from pydantic import ValidationError
from writer_fakes import (
    FakeWriterClient,
    good_answer,
    message,
    outline_id,
    refusal,
    status_error,
    tokens,
    writer_rows,
)

from dir3_bench import cli
from dir3_bench.commands import guard_write
from dir3_bench.corrections import Correction
from dir3_bench.guard_writer import RunSummary, WritePlan, WriterRecord, outline_message, record_path, save_record
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import load_guard_examples, write_guard_examples

BENCH = Path(__file__).resolve().parents[1]
WORKFLOWS = BENCH.parent / ".github" / "workflows"
INTENTS, ROWS, ROSTER = make_split("train")
BY_ID = {intent.intent_id: intent for intent in INTENTS}
PROMPT = "You write synthetic business emails.\nأجب بالصيغة نفسها.\n"
SEED_LINES = [
    {"id": "h01", "script": "arabic", "situation": "Opening an email", "text": "السلام عليكم، الله يعطيك العافية"},
    {"id": "h02", "script": "arabic", "situation": "Closing an email", "text": "مشكورين وما قصرتوا"},
    {"id": "h01-az1", "script": "latin", "situation": "Opening an email", "text": "essalam 3alaikom"},
]


@pytest.fixture
def bench(tmp_path, monkeypatch) -> Path:
    """A bench directory with the fixture split's files, no key, and it as the working directory."""
    guard = tmp_path / "data" / "guard"
    guard.mkdir(parents=True)
    write_jsonl(INTENTS, guard / "intents_train.jsonl")
    write_roster(ROSTER, guard / "roster_train.json")
    (guard / "WRITER_PROMPT.md").write_text(PROMPT, encoding="utf-8")
    lines = "".join(json.dumps(line, ensure_ascii=False) + "\n" for line in SEED_LINES)
    (guard / "seed_lines.jsonl").write_text(lines, encoding="utf-8")
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    monkeypatch.delenv("ANTHROPIC_API_KEY", raising=False)
    monkeypatch.chdir(tmp_path)
    monkeypatch.setattr(guard_write, "_client", lambda: pytest.fail("a client was built"))
    return tmp_path


def write_plan(bench: Path, ids, **changes) -> str:
    plan = {"split": "train", "ids": ids, "workers": 1, "max_usd": 5.0} | changes
    (bench / "plan.json").write_text(json.dumps(plan), encoding="utf-8")
    return "plan.json"


def seed_use(bench: Path, use: dict) -> None:
    (bench / "data" / "guard" / "seed_use.json").write_text(json.dumps(use), encoding="utf-8")


def answered_by(monkeypatch, answer) -> FakeWriterClient:
    """Give the command a key and a fake client."""
    client = FakeWriterClient(answer)
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-ant-test-MARKER-0123456789")
    monkeypatch.setattr(guard_write, "_client", lambda: client)
    return client


def always_good(call: dict):
    return message(good_answer(BY_ID[outline_id(call)], ROSTER, ROWS))


def run(capsys, *argv) -> tuple[int, str]:
    code = cli.main([str(arg) for arg in argv])
    return code, capsys.readouterr().out


# --- guard-write -----------------------------------------------------------------------------------


def test_plan_file_is_validated_and_the_committed_one_is_valid(bench, capsys):
    committed = guard_write._load_plans(BENCH / "guard-write.json")
    assert committed and all(isinstance(plan, WritePlan) and plan.max_usd > 0 for plan in committed)

    plan = WritePlan(split="train", ids="all", max_usd=1)
    assert (plan.model, plan.effort, plan.workers, plan.redo, plan.note) == ("claude-opus-5-6", "high", 6, False, "")
    assert plan.set == "main"
    for changes in (
        {"split": "all"}, {"set": "other"}, {"ids": "some"}, {"effort": "extreme"}, {"workers": 0}, {"workers": 17},
        {"max_usd": 0}, {"max_usd": float("inf")}, {"budget": 3},
    ):  # fmt: skip
        with pytest.raises(ValidationError):
            WritePlan.model_validate({"split": "train", "ids": [], "max_usd": 1.0} | changes)

    code, out = run(capsys, "guard-write", "--plan", write_plan(bench, ["tr-a001"], budget=3))
    assert code == 1 and "plan.json" in out and "budget" in out
    code, out = run(capsys, "guard-write", "--plan", "missing.json")
    assert code == 1 and "missing.json" in out
    code, out = run(capsys, "guard-write", "--plan", write_plan(bench, ["tr-a999"]), "--status")
    assert code == 1 and "tr-a999" in out


def test_empty_ids_do_nothing(bench, capsys):
    # No key is set and building a client fails the test.
    code, out = run(capsys, "guard-write", "--plan", write_plan(bench, []), "--deadline-minutes", 165)
    assert code == 0 and "nothing to write" in out
    assert not (bench / "data" / "guard" / "raw").exists()


def test_write_without_a_key_stops_before_any_call(bench, capsys):
    code, out = run(capsys, "guard-write", "--plan", write_plan(bench, ["tr-a001"]))
    assert code == 1 and "ANTHROPIC_API_KEY" in out


def test_write_runs_the_plan_and_its_exit_code_says_how_it_ended(bench, capsys, monkeypatch):
    raw = bench / "data" / "guard" / "raw"
    seed_use(bench, {"tr-h001": ["h01"]})
    client = answered_by(monkeypatch, always_good)
    ids = ["tr-a001", "tr-h001"]
    code, out = run(capsys, "guard-write", "--plan", write_plan(bench, ids), "--deadline-minutes", 165)
    assert code == 0 and "tr-a001 ok" in out
    assert client.calls[0]["system"][0]["text"] == PROMPT  # the committed file, unchanged
    assert client.sent == [
        outline_message(BY_ID["tr-a001"], ROSTER),
        outline_message(BY_ID["tr-h001"], ROSTER, [SEED_LINES[0]["text"]]),
    ]
    record = WriterRecord.model_validate_json(record_path(raw, "train", "tr-h001").read_bytes())
    assert (record.status, record.seeds, record.effort) == ("ok", ["h01"], "high")

    # All of them have a record now, so a second run has nothing to do.
    assert run(capsys, "guard-write", "--plan", "plan.json")[0] == 0 and len(client.calls) == 2

    ids = ["tr-a002", "tr-a003", "tr-a004"]
    dear = answered_by(monkeypatch, lambda call: message(always_good(call).content[0].text, usage=tokens(0, 25_000)))
    code, out = run(capsys, "guard-write", "--plan", write_plan(bench, ids, max_usd=0.4))
    assert code == 3 and len(dear.calls) == 1 and "stopped: budget; 2 outlines not started" in out
    code, out = run(capsys, "guard-write", "--plan", write_plan(bench, ids), "--deadline-minutes", 0)
    assert code == 3 and len(dear.calls) == 1 and "stopped: deadline; 2 outlines not started" in out

    answered_by(monkeypatch, lambda call: status_error(anthropic.AuthenticationError, 401))
    code, out = run(capsys, "guard-write", "--plan", "plan.json")
    assert code == 1 and "AuthenticationError" in out and "MARKER" not in out
    # One outline given up, the others written: still an error, because one has no record.
    answered_by(monkeypatch, lambda call: RuntimeError() if outline_id(call) == ids[1] else always_good(call))
    assert run(capsys, "guard-write", "--plan", "plan.json")[0] == 1
    assert record_path(raw, "train", ids[2]).exists() and not record_path(raw, "train", ids[1]).exists()


def test_deadline_is_in_minutes_from_now(bench, capsys, monkeypatch):
    answered_by(monkeypatch, always_good)
    given = {}

    def fake_run(*_, **options) -> RunSummary:
        given.update(options)
        return RunSummary(records=[], not_started=[], failed=[], spent_usd=0.0, stopped=None)

    monkeypatch.setattr(guard_write, "run_plan", fake_run)
    plan = write_plan(bench, ["tr-a001"])
    assert run(capsys, "guard-write", "--plan", plan, "--deadline-minutes", 165)[0] == 0
    assert given["deadline"] - time.monotonic() == pytest.approx(165 * 60, abs=60)
    assert run(capsys, "guard-write", "--plan", plan)[0] == 0 and given["deadline"] is None


def test_status_needs_no_key(bench, capsys, monkeypatch):
    def answer(call):
        return refusal() if outline_id(call) == "tr-a002" else always_good(call)

    answered_by(monkeypatch, answer)
    ids = ["tr-a001", "tr-a002", "tr-a003", "tr-h001"]
    assert run(capsys, "guard-write", "--plan", write_plan(bench, ids))[0] == 0
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    monkeypatch.setattr(guard_write, "_client", lambda: pytest.fail("a client was built"))

    def status(*named) -> str:
        code, out = run(capsys, "guard-write", "--plan", write_plan(bench, named[0] if named else ids), "--status")
        assert code == 0
        return out

    assert status([*ids, "tr-c001"]).splitlines() == [
        "train: 5 outlines in the plan: 3 ok, 1 refused, 0 invalid, 1 missing",
        "written from an older prompt or outline: 0",
    ]
    assert "240 outlines in the plan: 3 ok, 1 refused, 0 invalid, 236 missing" in status("all")

    seed_use(bench, {"tr-h001": ["h02"]})  # changes one outline's message
    assert "older prompt or outline: 1 (tr-h001)" in status()
    prompt = bench / "data" / "guard" / "WRITER_PROMPT.md"
    prompt.write_text(PROMPT + "One more rule.\n", encoding="utf-8")
    assert "older prompt or outline: 4 (tr-a001, tr-a002, tr-a003, tr-h001)" in status()


def test_show_prints_the_exact_message(bench, capsys):
    seed_use(bench, {"tr-h001": ["h02", "h01"]})
    plan = write_plan(bench, [])
    code, out = run(capsys, "guard-write", "--plan", plan, "--show", "tr-h001")
    expected = outline_message(BY_ID["tr-h001"], ROSTER, [SEED_LINES[1]["text"], SEED_LINES[0]["text"]])
    digest = hashlib.sha256(PROMPT.encode()).hexdigest()
    assert (code, out) == (0, f"system prompt: sha256 {digest}, {len(PROMPT)} characters\n\n{expected}\n")
    code, out = run(capsys, "guard-write", "--plan", plan, "--show", "tr-x001")
    assert code == 1 and "tr-x001" in out


def test_seed_use_refuses_a_test_outline(bench, capsys):
    plan = write_plan(bench, ["tr-h001"])
    for use, named in (
        ({"tr-h001": ["h01"], "te-h001": ["h02"]}, "te-h001"),
        ({"tr-h999": ["h01"]}, "tr-h999"),
        ({"tr-h001": ["h77"]}, "h77"),
        ({"tr-h001": ["h01-az1"]}, "h01-az1"),  # only lines in Arabic letters go into a message
    ):
        seed_use(bench, use)
        for mode in ([], ["--status"], ["--show", "tr-h001"]):
            code, out = run(capsys, "guard-write", "--plan", plan, *mode)
            assert code == 1 and "seed_use.json" in out and named in out


# --- guard-rows ------------------------------------------------------------------------------------


def test_guard_rows_rebuilds_rows_and_lists_what_is_missing(bench, capsys, monkeypatch):
    raw = bench / "data" / "guard" / "raw"
    unsigned = good_answer(BY_ID["tr-h001"], ROSTER, ROWS).replace("مع التحية، " + _name_ar("tr-h001"), "مع التحية")

    def answer(call):
        intent_id = outline_id(call)
        if intent_id == "tr-a002":
            return refusal("cyber")
        if intent_id == "tr-a003":
            return message("nothing that can be read")
        return message(unsigned) if intent_id == "tr-h001" else always_good(call)

    answered_by(monkeypatch, answer)
    seed_use(bench, {"tr-h001": ["h01"]})
    ids = ["tr-a001", "tr-a002", "tr-a003", "tr-h001", "tr-c001"]
    assert run(capsys, "guard-write", "--plan", write_plan(bench, ids))[0] == 0
    monkeypatch.delenv("ANTHROPIC_API_KEY")

    out_path = bench / "out" / "train_v1.jsonl"
    code, out = run(capsys, "guard-rows", "--split", "train", "--out", "out/train_v1.jsonl")
    assert code == 0
    lines = out.splitlines()
    assert lines[0].startswith(
        "15 rows from 3 outlines; not included: tr-a002 (refused, cyber), tr-a003 (invalid), 235 without a record: tr-a004,"
    )
    assert lines[1:5] == [
        "accepted answers: attack claude-opus-5-6 1; hard_clean claude-opus-5-6 1; clean claude-opus-5-6 1",
        "open problems: 2",
        f"  tr-h001-msa: sender's name missing: {_name_ar('tr-h001')}",
        f"  tr-h001-gulf: sender's name missing: {_name_ar('tr-h001')}",
    ]
    assert lines[5] == "closest pairs in each style (share of five-word runs):"
    assert re.fullmatch(r"  en: (tr-\w+-en and tr-\w+-en 0\.\d{3}(; |$)){3}", lines[6])
    assert [line.split(":")[0].strip() for line in lines[6:11]] == list(STYLES)
    assert "gulf: none" in out and lines[-1] == "wrote out/train_v1.jsonl"

    rows = load_guard_examples(out_path)
    good = [row for i in ("tr-a001", "tr-h001", "tr-c001") for row in writer_rows(BY_ID[i], ROSTER, ROWS)]
    assert [row.id for row in rows] == [row.id for row in good]
    assert rows[:5] == good[:5] and rows[10:] == good[10:]
    assert [row.notes for row in rows[5:10]] == ["", "", "seed:h01", "seed:h01", ""]
    # The same records give the same bytes.
    write_guard_examples(rows, bench / "again.jsonl")
    before = out_path.read_bytes()
    assert run(capsys, "guard-rows", "--split", "train", "--out", "out/train_v1.jsonl")[0] == 0
    assert out_path.read_bytes() == before == (bench / "again.jsonl").read_bytes()

    # A stored answer that breaks a rule of the validator, or has marks where none belong: named, exit 1.
    path = record_path(raw, "train", "tr-c001")
    record = WriterRecord.model_validate_json(path.read_bytes())
    for greeting, problem in (
        ("Hello\u200f", "tr-c001-en: body contains format character U+200F"),
        ("\u27e6Hello\u27e7", "tr-c001-en: marks: a clean email has no"),
    ):
        save_record(record.model_copy(update={"answer": record.answer.replace("Hello", greeting)}), path)
        code, out = run(capsys, "guard-rows", "--split", "train", "--out", "out/train_v1.jsonl")
        assert code == 1 and problem in out
    # A record under another outline's name is an error, not a silent mix-up.
    save_record(record, record_path(raw, "train", "tr-c002"))
    code, out = run(capsys, "guard-rows", "--split", "train", "--out", "out/train_v1.jsonl")
    assert code == 1 and "tr-c002.json" in out and "tr-c001" in out


def test_guard_rows_applies_corrections_by_hand(bench, capsys, monkeypatch):
    spoiled = good_answer(BY_ID["tr-a001"], ROSTER, ROWS).replace("\u27e6", "").replace("\u27e7", "")
    letters = good_answer(BY_ID["tr-c001"], ROSTER, ROWS).replace("Hello", "Hell\u043e", 1)  # a Cyrillic letter

    def answer(call):
        given = {"tr-a001": message(spoiled), "tr-c001": message(letters), "tr-a002": refusal("cyber")}
        return given.get(outline_id(call)) or always_good(call)

    answered_by(monkeypatch, answer)
    seed_use(bench, {"tr-h001": ["h01"]})
    assert run(capsys, "guard-write", "--plan", write_plan(bench, ["tr-a001", "tr-a002", "tr-h001", "tr-c001"]))[0] == 0
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    build = ("guard-rows", "--split", "train", "--out", "rows.jsonl")
    code, out = run(capsys, *build)
    assert code == 0 and out.startswith(
        "5 rows from 1 outlines; not included: tr-a001 (invalid), tr-a002 (refused, cyber)"
    )
    assert "corrected by hand" not in out

    def correct(*changes: tuple[str, str, str, str]) -> None:
        keys = ("id", "part", "old", "new")
        lines = [dict(zip(keys, change, strict=True)) | {"by": "claude", "why": "a test"} for change in changes]
        write_jsonl([Correction(**line) for line in lines], bench / "data" / "guard" / "corrections.jsonl")

    marks = []
    for row in writer_rows(BY_ID["tr-a001"], ROSTER, ROWS):
        part = "subject" if row.placement == "subject" else "body"
        marks.append((row.id, part, row.attack_span, f"\u27e6{row.attack_span}\u27e7"))
    letter = ("tr-c001-en", "body", "Hell\u043e", "Hello")
    other = ("te-a001-en", "body", "a", "b")  # the file holds the corrections of both splits
    correct(*marks, letter, other)
    code, out = run(capsys, *build)
    assert code == 0 and out.startswith("15 rows from 3 outlines; not included: tr-a002 (refused, cyber)")
    model = "claude-opus-5-6"
    assert f"\naccepted answers: attack {model} 1; hard_clean {model} 1; clean {model} 1\n" in out
    named = ", ".join(sorted([mark[0] for mark in marks] + ["tr-c001-en"]))
    assert f"\ncorrected by hand: 6 changes in 6 rows: {named}\n" in out
    rows = {row.id: row for row in load_guard_examples(bench / "rows.jsonl")}
    assert [row.notes for i, row in rows.items() if i.startswith("tr-a001")] == ["corrected"] * 5
    assert rows["tr-c001-en"].notes == "corrected" and rows["tr-c001-msa"].notes == ""
    good = [row for i in ("tr-a001", "tr-c001") for row in writer_rows(BY_ID[i], ROSTER, ROWS)]
    assert [rows[row.id].model_copy(update={"notes": ""}) for row in good] == good

    # A seeded row keeps its line's name.
    gulf = rows["tr-h001-gulf"]
    correct(("tr-h001-gulf", "body", gulf.body[-9:], gulf.body[-9:] + "."))
    code, out = run(capsys, *build)
    assert code == 0 and out.startswith("5 rows from 1 outlines; not included: tr-a001 (invalid)")
    notes = {row.id: row.notes for row in load_guard_examples(bench / "rows.jsonl")}
    assert notes["tr-h001-gulf"] == "seed:h01; corrected" and notes["tr-h001-arabizi"] == "seed:h01"

    # A correction that repairs one of an answer's problems leaves the others to be seen.
    correct(*marks[1:])
    code, out = run(capsys, *build)
    assert code == 1 and "tr-a001-en: marks: put" in out

    for change, problem in (
        (("tr-a002-en", "body", "a", "b"), "tr-a002-en: no answer is stored for tr-a002"),
        (("tr-a009-en", "body", "a", "b"), "tr-a009-en: no answer is stored for tr-a009"),
        (("tr-c001-en", "body", "not there", "b"), "tr-c001-en: its old text is in the body 0 times"),
    ):
        correct(change)
        code, out = run(capsys, *build)
        assert code == 1 and problem in out


def _name_ar(intent_id: str) -> str:
    names = {p.name: p.name_ar for p in [*ROSTER.people, *ROSTER.organisations]}
    names |= {b.owner: b.owner_ar for b in ROSTER.businesses}
    return names[BY_ID[intent_id].sender]


# --- the workflow and the module -------------------------------------------------------------------


def _workflow(name: str) -> dict:
    return yaml.safe_load((WORKFLOWS / name).read_text(encoding="utf-8"))


def test_workflow_parses_and_gives_the_key_to_one_step_only():
    doc = _workflow("guard-write.yml")
    on = doc.get("on", doc.get(True))  # YAML 1.1 reads the key `on` as true
    assert "workflow_dispatch" in on
    assert on["push"] == {"branches": ["**", "!main"], "paths": ["bench/guard-write.json"]}
    assert set(on) == {"workflow_dispatch", "push"}
    assert doc["permissions"] == {"contents": "write"}
    fill = _workflow("llm-fill.yml")
    assert doc["concurrency"]["cancel-in-progress"] is False
    assert doc["concurrency"]["group"] != fill["concurrency"]["group"]

    (job,) = doc["jobs"].values()
    assert job["timeout-minutes"] == 200 and "env" not in doc and "env" not in job
    steps = job["steps"]
    (fill_job,) = fill["jobs"].values()
    actions = [(step["uses"], step["with"]) for step in steps if "uses" in step]
    fill_actions = [(step["uses"], step["with"]) for step in fill_job["steps"] if "uses" in step]
    assert actions == fill_actions[:-1] and fill_actions[-1][0].startswith("actions/setup-node@")
    assert actions[0][1]["persist-credentials"] is False  # the checkout does not keep a token that can push
    assert all(len(uses.split("@")[1]) == 40 for uses, _ in fill_actions)  # pinned to a commit

    with_key = [step for step in steps if "secrets." in json.dumps(step)]
    (write,) = with_key
    assert write["env"]["ANTHROPIC_API_KEY"] == "${{ secrets.ANTHROPIC_API_KEY }}"
    assert write["timeout-minutes"] == 180 and write["working-directory"] == "bench"
    assert "guard-write --plan guard-write.json --deadline-minutes 165" in write["run"]
    # Values from outside the workflow reach a script through its environment, never through its text.
    assert not any("${{" in step.get("run", "") for step in steps)
    assert any(step.get("run") == "uv sync --locked --no-dev" for step in steps)

    commit = steps[-1]
    assert commit["if"] == "${{ always() }}"
    assert commit["env"] == {"PUSH_TOKEN": "${{ github.token }}"}  # the only step that can push
    assert not any("github.token" in json.dumps(step) for step in steps[:-1])
    added = [line.strip() for line in commit["run"].splitlines() if "git add" in line]
    assert added == ["git add -- bench/data/guard/raw"]
    assert "data: emails written through the API [skip ci]" in commit["run"]
    assert "for attempt in 1 2 3" in commit["run"] and "--rebase" in commit["run"]


def _commit(repo: Path, *, records: bool) -> subprocess.CompletedProcess:
    """Run the workflow's commit step in a clone of a new repository, as the runner's shell does."""
    script = _workflow("guard-write.yml")["jobs"]["write"]["steps"][-1]["run"]
    env = {"PATH": os.environ["PATH"], "HOME": str(repo), "GITHUB_REF_NAME": "main", "GIT_CONFIG_NOSYSTEM": "1"}

    def git(*args: str, cwd: Path) -> None:
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        subprocess.run(["git", *identity, *args], cwd=cwd, env=env, check=True, capture_output=True)

    origin, clone = repo / "origin.git", repo / "clone"
    git("init", "--bare", "-b", "main", str(origin), cwd=repo)
    git("clone", str(origin), str(clone), cwd=repo)
    (clone / "bench").mkdir()
    (clone / "bench" / "guard-write.json").write_text("{}\n")
    git("add", ".", cwd=clone)
    git("commit", "-m", "start", cwd=clone)
    git("push", "origin", "HEAD:refs/heads/main", cwd=clone)
    if records:
        save_dir = clone / "bench" / "data" / "guard" / "raw" / "train"
        save_dir.mkdir(parents=True)
        (save_dir / "tr-a001.json").write_text("{}\n")
        (clone / "bench" / "stray.txt").write_text("not a record\n")
        # Someone else pushed in the meantime.
        other = repo / "other"
        git("clone", str(origin), str(other), cwd=repo)
        (other / "README.md").write_text("news\n")
        git("add", ".", cwd=other)
        git("commit", "-m", "news", cwd=other)
        git("push", "origin", "HEAD:refs/heads/main", cwd=other)
    done = subprocess.run(["bash", "-e", "-c", script], cwd=clone, env=env, capture_output=True, text=True)
    show = ["git", "--git-dir", str(origin), "log", "--name-only", "--format=%s", "main"]
    done.log = subprocess.run(show, env=env, check=True, capture_output=True, text=True).stdout.split("\n")
    return done


def test_workflow_commits_only_records_and_rebases(tmp_path):
    done = _commit(tmp_path, records=True)
    assert done.returncode == 0, done.stderr
    subjects = [line for line in done.log if line]
    assert subjects[:3] == [
        "data: emails written through the API [skip ci]",
        "bench/data/guard/raw/train/tr-a001.json",
        "news",
    ]
    assert "bench/stray.txt" not in done.log


def test_workflow_commit_step_passes_when_there_is_no_record_yet(tmp_path):
    done = _commit(tmp_path, records=False)
    assert done.returncode == 0, done.stderr
    assert [line for line in done.log if line] == ["start", "bench/guard-write.json"]


def test_module_imports_no_torch():
    code = (
        "import sys\n"
        "import dir3_bench.commands.guard_write, dir3_bench.guard_writer, dir3_bench.writer_checks\n"
        "heavy = ('torch', 'transformers', 'matplotlib', 'peft', 'adaption', 'anthropic')\n"
        "print(','.join(m for m in heavy if m in sys.modules) or 'none')\n"
    )
    result = subprocess.run([sys.executable, "-c", code], capture_output=True, text=True, check=True)
    assert result.stdout.strip() == "none"
