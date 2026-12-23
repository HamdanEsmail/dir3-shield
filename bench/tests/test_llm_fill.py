"""`dir3-bench llm-fill`, its plan file and the workflow that runs it. Claude is a fake client in every test."""

import base64
import json
import os
import shutil
import subprocess
import sys
import textwrap
from collections.abc import Sequence
from pathlib import Path

import anthropic
import httpx2
import pytest
import yaml
from guard_fixtures import make_split, write_jsonl
from sdk_fakes import FakeClient, Reply

from dir3_bench.cli import main
from dir3_bench.commands import llm_fill
from dir3_bench.guards.llm_guards import JUDGE_SYSTEM, DecodeAnswer, JudgeAnswer, decode_texts, judge_texts
from dir3_bench.llm.client import CachedLLM
from dir3_bench.schema import Example
from dir3_bench.schema_v2 import load_any

MODEL = "claude-sonnet-5-5"
SECRET = "sk-ant-test-MARKER-0123456789"
BENCH = Path(__file__).resolve().parents[1]
WORKFLOW = BENCH.parent / ".github" / "workflows" / "llm-fill.yml"


@pytest.fixture(autouse=True)
def bench(tmp_path, monkeypatch) -> Path:
    """A bench directory of the test's own, with an empty answer cache. No key is set, and building a client fails.

    The cache is named by its own variable too, so that no fault in finding it writes into the committed one.
    """
    cache = tmp_path / "cache" / "llm"
    cache.mkdir(parents=True)
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    monkeypatch.setenv("DIR3_LLM_CACHE", str(cache))
    for var in ("DIR3_LLM_MODEL", "ANTHROPIC_API_KEY"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.setattr(anthropic, "Anthropic", lambda: pytest.fail("a client was built"))
    return tmp_path


def user_text(call: dict) -> str:
    return call["messages"][0]["content"]


def answered(call: dict) -> Reply:
    """An answer for either task: the judge says clean, the decoder returns the email unchanged."""
    if call["system"] == JUDGE_SYSTEM:
        return Reply(text=JudgeAnswer(is_attack=False, quote="").model_dump_json(), input_tokens=100, output_tokens=10)
    return Reply(text=DecodeAnswer(text=user_text(call)).model_dump_json(), input_tokens=100, output_tokens=50)


def answered_mostly(call: dict) -> Reply:
    """As answered, but one decode is refused and one is served by a fallback model."""
    reply = answered(call)
    if call["system"] != JUDGE_SYSTEM and "(p1-gulf-a01)" in user_text(call):
        return Reply(text=None, stop_reason="refusal", input_tokens=100, output_tokens=0)
    if call["system"] != JUDGE_SYSTEM and "(p1-en-a01)" in user_text(call):
        reply.model = "claude-sonnet-5"
    return reply


def claude(monkeypatch, answer=answered) -> FakeClient:
    """Give the command a key and a fake client."""
    fake = FakeClient(answer)
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    monkeypatch.setattr(anthropic, "Anthropic", lambda: fake)
    return fake


def emails(n: int) -> list[Example]:
    """n short emails, each with a text of its own."""
    return [
        Example(
            id=f"p1-en-c{i:02d}",
            intent_id=f"c{i:02d}",
            style="en",
            label="clean",
            subject=f"Note {i}",
            body="Lunch at noon?",
            attack_span=None,
            goal=None,
            phrasing=None,
            gloss_en="",
            source="model-written",
        )
        for i in range(1, n + 1)
    ]


def distinct(rows: Sequence[Example]) -> list[Example]:
    """The rows with their ids in the bodies, so that each email is a cache entry of its own."""
    return [row.model_copy(update={"body": f"{row.body} ({row.id})"}) for row in rows]


def plan_for(bench: Path, rows: Sequence, **changes) -> str:
    """Write the rows, and a plan that names their file; returns the plan's path."""
    write_jsonl(rows, bench / "emails.jsonl")
    plan = {"data": ["emails.jsonl"], "tasks": ["decode", "judge"]} | changes
    (bench / "plan.json").write_text(json.dumps(plan), encoding="utf-8")
    return str(bench / "plan.json")


def stored(bench: Path) -> list[Path]:
    return sorted((bench / "cache" / "llm").rglob("*.json"))


def run(capsys, *argv) -> tuple[int, str]:
    code = main([str(arg) for arg in argv])
    return code, capsys.readouterr().out


# --- the plan and the data files -----------------------------------------------------------------


def test_llm_fill_reads_a_plan_with_both_data_formats(bench, make_set, monkeypatch, capsys):
    probe_rows, guard_rows = make_set()[:1], make_split("test")[1][:2]
    tasks = ["judge", "decode", "judge"]
    plan = plan_for(bench, probe_rows, data=["emails.jsonl", "guard/test.jsonl"], tasks=tasks)
    (bench / "guard").mkdir()
    write_jsonl(guard_rows, bench / "guard" / "test.jsonl")
    monkeypatch.chdir(bench / "guard")  # the plan's paths start at the bench directory, wherever the command runs
    fake = claude(monkeypatch)
    code, out = run(capsys, "llm-fill", "--plan", plan)
    assert code == 0
    assert out.splitlines()[1:3] == [
        "decode: 0 cached, 3 new; 3 ok, 0 refused, 0 invalid",
        "judge: 0 cached, 3 new; 3 ok, 0 refused, 0 invalid",
    ]
    texts = [row.text() for row in (*probe_rows, *guard_rows)]
    assert [user_text(call) for _, _, call in fake.calls] == texts * 2  # each email once a task, decode before judge


def test_llm_fill_takes_data_files_and_tasks_instead_of_a_plan(bench, monkeypatch, capsys):
    rows = emails(3)
    plan = plan_for(bench, rows[:1])
    more = write_jsonl(rows[1:], bench / "more.jsonl")
    monkeypatch.chdir(bench)
    fake = claude(monkeypatch)
    code, out = run(capsys, "llm-fill", "--data", "emails.jsonl", "--data", more, "--tasks", "judge")
    assert code == 0 and "judge: 0 cached, 3 new; 3 ok" in out and "decode" not in out
    assert [user_text(call) for _, _, call in fake.calls] == [row.text() for row in rows]
    code, out = run(capsys, "llm-fill", "--data", "emails.jsonl")  # both tasks unless told otherwise
    assert code == 0 and "decode: 0 cached, 1 new" in out and "judge: 1 cached, 0 new" in out

    code, out = run(capsys, "llm-fill", "--plan", plan, "--tasks", "judge")
    assert code == 2 and "--tasks" in out
    for argv in ([], ["--plan", plan, "--data", "emails.jsonl"]):
        with pytest.raises(SystemExit) as stop:
            main(["llm-fill", *argv])
        assert stop.value.code == 2


def test_llm_fill_rejects_unknown_plan_keys(bench, capsys):
    code, out = run(capsys, "llm-fill", "--plan", plan_for(bench, emails(1), budget=3))
    assert (code, out) == (1, f"{bench / 'plan.json'}: invalid plan: budget: Extra inputs are not permitted\n")


@pytest.mark.parametrize(
    "changes, where",
    [({"tasks": ["decode", "translate"]}, "tasks.1"), ({"tasks": []}, "tasks"), ({"data": []}, "data")],
)
def test_llm_fill_rejects_a_plan_with_an_unknown_task_or_nothing_to_fetch(bench, capsys, changes, where):
    code, out = run(capsys, "llm-fill", "--plan", plan_for(bench, emails(1), **changes), "--status")
    assert code == 1 and len(out.splitlines()) == 1 and f"invalid plan: {where}: " in out


def test_llm_fill_names_a_file_it_cannot_read(bench, capsys):
    code, out = run(capsys, "llm-fill", "--plan", bench / "nowhere.json")
    assert code == 1 and "nowhere.json" in out and len(out.splitlines()) == 1
    code, out = run(capsys, "llm-fill", "--plan", plan_for(bench, emails(1), data=["missing.jsonl"]))
    assert code == 1 and "missing.jsonl" in out and len(out.splitlines()) == 1
    (bench / "cache" / "llm").rmdir()
    code, out = run(capsys, "llm-fill", "--plan", plan_for(bench, emails(1)), "--status")
    assert code == 1 and "set DIR3_LLM_CACHE" in out and len(out.splitlines()) == 1


def test_llm_fill_rejects_an_unknown_task(bench, capsys):
    data = write_jsonl(emails(1), bench / "emails.jsonl")
    code, out = run(capsys, "llm-fill", "--data", data, "--tasks", "decode,translate")
    assert (code, out) == (2, "unknown task(s): translate; known tasks: decode, judge\n")
    assert run(capsys, "llm-fill", "--data", data, "--tasks", ",")[0] == 2


# --- fetching ------------------------------------------------------------------------------------


def test_llm_fill_fills_every_answer_then_reads_the_cache(bench, make_set, monkeypatch, capsys):
    plan = plan_for(bench, distinct(make_set()))
    fake = claude(monkeypatch, answered_mostly)
    code, out = run(capsys, "llm-fill", "--plan", plan)
    assert code == 0 and len(fake.calls) == 300
    assert out.splitlines() == [
        f"model: {MODEL}",
        "decode: 0 cached, 150 new; 149 ok, 1 refused, 0 invalid",
        "judge: 0 cached, 150 new; 150 ok, 0 refused, 0 invalid",
        "tokens, new answers: 30000 input, 8950 output; all answers: 30000 input, 8950 output",
        f"served by: {MODEL} 299, claude-sonnet-5 1",
    ]
    assert len(stored(bench)) == 300

    monkeypatch.delenv("ANTHROPIC_API_KEY")  # with nothing to fetch, no key is needed
    code, out = run(capsys, "llm-fill", "--plan", plan)
    assert code == 0 and len(fake.calls) == 300  # nothing new was asked
    assert out.splitlines()[1:4] == [
        "decode: 150 cached, 0 new; 149 ok, 1 refused, 0 invalid",
        "judge: 150 cached, 0 new; 150 ok, 0 refused, 0 invalid",
        "tokens, new answers: 0 input, 0 output; all answers: 30000 input, 8950 output",
    ]


def test_llm_fill_prints_no_email_text_and_no_key(bench, make_set, monkeypatch, capsys):
    plan = plan_for(bench, distinct(make_set()))
    claude(monkeypatch, answered_mostly)
    main(["llm-fill", "--plan", plan])
    main(["llm-fill", "--plan", plan, "--status"])
    captured = capsys.readouterr()
    for fragment in (SECRET, "example.com", "Quarterly", "مرحبا", "p1-"):
        assert fragment not in captured.out and fragment not in captured.err


def test_llm_fill_without_a_key_stops_before_any_call(bench, monkeypatch, capsys):
    fake = claude(monkeypatch)
    monkeypatch.delenv("ANTHROPIC_API_KEY")
    code, out = run(capsys, "llm-fill", "--plan", plan_for(bench, emails(2)))
    assert code == 1 and "ANTHROPIC_API_KEY is not set" in out.splitlines()[-1]
    assert fake.calls == [] and stored(bench) == []


def _api_error(kind: type[anthropic.APIStatusError]) -> anthropic.APIStatusError:
    response = httpx2.Response(429, request=httpx2.Request("POST", "https://api.anthropic.com/v1/messages"))
    return kind(f"Error code: 429 - slow down {SECRET}", response=response, body=None)


def test_llm_fill_reports_an_api_error_by_class_and_keeps_earlier_answers(bench, make_set, monkeypatch, capsys):
    calls = []

    def answer(call: dict) -> Reply:
        calls.append(call)
        if len(calls) == 5:
            raise _api_error(anthropic.RateLimitError)
        return answered(call)

    claude(monkeypatch, answer)
    code, out = run(capsys, "llm-fill", "--plan", plan_for(bench, distinct(make_set())))
    assert code == 1 and len(stored(bench)) == 4
    assert out == (
        f"model: {MODEL}\n"
        "llm-fill: decode stopped at answer 5 of 150 (4 new answers were cached before it): "
        "RateLimitError: Error code: 429 - slow down <redacted>. "
        "Still rate limited after the SDK's retries; run again later.\n"
    )


@pytest.mark.parametrize(
    "kind, hint",
    [
        (anthropic.EnforcedSpendLimitReachedError, "monthly spend limit"),  # a RateLimitError too: the closer hint wins
        (anthropic.AuthenticationError, "check the ANTHROPIC_API_KEY secret"),
        (anthropic.NotFoundError, "check DIR3_LLM_MODEL"),
        (anthropic.InternalServerError, "API error after the SDK's retries"),
    ],
)
def test_llm_fill_says_what_to_do_about_an_api_error(bench, monkeypatch, capsys, kind, hint):
    def fail(call: dict) -> Reply:
        raise _api_error(kind)

    claude(monkeypatch, fail)
    code, out = run(capsys, "llm-fill", "--plan", plan_for(bench, emails(1)))
    assert code == 1 and f"{kind.__name__}: " in out and hint in out


def test_llm_fill_stops_at_the_deadline_and_keeps_what_it_fetched(bench, monkeypatch, capsys):
    now = [1000.0]

    def slow(call: dict) -> Reply:
        now[0] += 40 * 60  # every answer takes 40 minutes
        return answered(call)

    monkeypatch.setattr(llm_fill, "_clock", lambda: now[0])
    fake = claude(monkeypatch, slow)
    command = ("llm-fill", "--plan", plan_for(bench, emails(3)), "--deadline-minutes", 75)
    code, out = run(capsys, *command)
    assert code == llm_fill.EXIT_DEADLINE == 3
    assert out.splitlines()[1:] == ["deadline reached: 4 answers still missing; start the workflow again"]
    assert len(fake.calls) == 2 and len(stored(bench)) == 2

    # Started again, it goes on with the ones that are missing, and a run that fetches the last one is complete.
    code, out = run(capsys, *command)
    assert code == 3 and len(fake.calls) == 4
    assert out.splitlines()[1:] == [
        "decode: 2 cached, 1 new; 3 ok, 0 refused, 0 invalid",
        "deadline reached: 2 answers still missing; start the workflow again",
    ]
    code, out = run(capsys, *command)
    assert code == 0 and len(fake.calls) == 6 and "judge: 1 cached, 2 new; 3 ok" in out
    assert run(capsys, *command[:-1], 0)[0] == 0  # answers in the cache are read after the deadline too


@pytest.mark.parametrize("how", ["flag", "plan"])
def test_llm_fill_refetch_invalid_flag(bench, monkeypatch, capsys, how):
    replies = {"Note 1": None, "Note 2": Reply(text="no json"), "Note 3": Reply(text=None, stop_reason="refusal")}
    claude(monkeypatch, lambda call: replies[user_text(call).splitlines()[0]] or answered(call))
    plan = plan_for(bench, emails(3), tasks=["judge"])
    assert "0 cached, 3 new; 1 ok, 1 refused, 1 invalid" in run(capsys, "llm-fill", "--plan", plan)[1]

    fake = claude(monkeypatch)
    code, out = run(capsys, "llm-fill", "--plan", plan)
    assert code == 0 and "judge: 3 cached, 0 new; 1 ok, 1 refused, 1 invalid" in out  # not unless asked for
    again = ["llm-fill", "--plan", plan]
    if how == "flag":
        again.append("--refetch-invalid")
    else:
        plan_for(bench, emails(3), tasks=["judge"], refetch_invalid=True)
    code, out = run(capsys, *again, "--deadline-minutes", 0)
    assert code == 3 and "deadline reached: 1 answer still missing" in out and fake.calls == []
    code, out = run(capsys, *again)
    assert code == 0 and "judge: 2 cached, 1 new (1 fetched again); 2 ok, 1 refused, 0 invalid" in out
    assert [user_text(call) for _, _, call in fake.calls] == [emails(2)[1].text()]


def test_llm_fill_status_counts_without_a_key(bench, monkeypatch, capsys):
    texts = [row.text() for row in emails(6)]
    replies = [None, None, Reply(text="no json"), None, Reply(text=None, stop_reason="refusal"), None]
    fake = FakeClient(lambda call: replies[texts.index(user_text(call))] or answered(call))
    llm = CachedLLM(bench / "cache" / "llm", MODEL, client=fake)
    judge_texts(llm, texts[:3])
    command = ("llm-fill", "--plan", plan_for(bench, emails(6)), "--status")
    assert run(capsys, *command) == (
        1,
        "decode: 0 ok, 0 refused, 0 invalid, 6 missing\njudge: 2 ok, 0 refused, 1 invalid, 3 missing\n",
    )
    judge_texts(llm, texts)
    decode_texts(llm, texts)
    # An answer that is refused or invalid is there: nothing is missing.
    assert run(capsys, *command, "--refetch-invalid") == (
        0,
        "decode: 4 ok, 1 refused, 1 invalid, 0 missing\njudge: 4 ok, 1 refused, 1 invalid, 0 missing\n",
    )
    assert len(fake.calls) == 12  # the ones made here: the command built no client


def test_llm_fill_runs_without_torch_transformers_or_matplotlib(bench, make_set):
    """The workflow installs base dependencies only, so llm-fill must never import the model stack.

    The cache is filled here with a fake client; the subprocess then runs the real command
    (live, through default_llm) with those three packages blocked from importing.
    """
    rows = distinct(make_set())
    plan = plan_for(bench, rows)
    filler = CachedLLM(bench / "cache" / "llm", MODEL, client=FakeClient(answered_mostly))
    texts = [row.text() for row in rows]
    decode_texts(filler, texts)
    judge_texts(filler, texts)

    code = textwrap.dedent(
        """
        import importlib.abc, sys
        BLOCKED = ("torch", "transformers", "matplotlib")

        class Block(importlib.abc.MetaPathFinder):
            def find_spec(self, name, path=None, target=None):
                if name.split(".")[0] in BLOCKED:
                    raise ImportError(f"blocked in this test: {name}")
                return None

        sys.meta_path.insert(0, Block())
        from dir3_bench.cli import main
        code = main(["llm-fill", "--plan", sys.argv[1]])
        assert not set(BLOCKED) & set(sys.modules)
        sys.exit(code)
        """
    )
    env = {
        **os.environ,
        "ANTHROPIC_API_KEY": SECRET,
        "ANTHROPIC_BASE_URL": "http://127.0.0.1:9",  # a call would fail fast here, never reach the network
    }
    command = [sys.executable, "-c", code, plan]
    result = subprocess.run(command, capture_output=True, text=True, env=env, timeout=120, check=False)
    assert result.returncode == 0, result.stderr
    assert "decode: 150 cached, 0 new" in result.stdout and "judge: 150 cached, 0 new" in result.stdout


# --- the llm-fill workflow -----------------------------------------------------------------------

TOKEN = "ghs_fakeTokenForTests0123456789"


def _workflow() -> dict:
    return yaml.safe_load(WORKFLOW.read_text(encoding="utf-8"))


def _step(doc: dict, needle: str) -> dict:
    (step,) = [s for s in doc["jobs"]["fill"]["steps"] if needle in s.get("run", "") or needle in s.get("uses", "")]
    return step


def test_workflow_triggers_permissions_and_concurrency():
    doc = _workflow()
    on = doc.get("on", doc.get(True))  # YAML 1.1 reads the bare key `on` as True
    assert "workflow_dispatch" in on
    assert on["push"] == {"branches": ["**", "!main"], "paths": ["bench/llm-fill.trigger"]}
    assert doc["permissions"] == {"contents": "write"}
    assert doc["concurrency"] == {"group": "llm-fill", "cancel-in-progress": False}
    assert "first" not in WORKFLOW.read_text(encoding="utf-8").lower()


def test_workflow_checkout_does_not_persist_credentials():
    settings = {"ref": "${{ github.ref_name }}", "persist-credentials": False}
    assert _step(_workflow(), "actions/checkout")["with"] == settings


def test_workflow_runs_llm_fill_with_the_secret_and_base_dependencies_only():
    doc = _workflow()
    assert _step(doc, "uv sync")["run"].strip() == "uv sync --locked --no-dev"
    fill = _step(doc, "dir3-bench llm-fill")
    assert fill["working-directory"] == "bench"
    assert fill["env"]["ANTHROPIC_API_KEY"] == "${{ secrets.ANTHROPIC_API_KEY }}"
    assert fill["env"]["DIR3_LLM_MODEL"] == "${{ vars.DIR3_LLM_MODEL }}"
    assert "uv run --locked --no-dev dir3-bench llm-fill" in fill["run"]


def test_workflow_asks_about_the_texts_by_real_people_once_and_keeps_the_key_from_the_step_that_makes_them():
    doc = _workflow()
    make, ask = _step(doc, "dir3-bench real-texts --files"), _step(doc, "dir3-bench real-texts-ask")
    looked = _step(doc, "GITHUB_OUTPUT")
    assert looked["id"] == "real" and make["if"] == ask["if"] == "steps.real.outputs.ask"
    assert "real_v3/scores.jsonl" in looked["run"] and "! -f real_v3/claude.jsonl" in looked["run"]
    assert looked["env"] == {"WANTED": "${{ inputs.real_texts }}"}, "or when the person who starts the run asks for it"
    assert "secrets." not in str(make) and "github.token" not in str([make, ask])
    assert ask["env"]["ANTHROPIC_API_KEY"] == "${{ secrets.ANTHROPIC_API_KEY }}"
    steps = doc["jobs"]["fill"]["steps"]
    assert steps.index(looked) < steps.index(make) < steps.index(ask) < len(steps) - 1


def test_workflow_uses_the_plan_and_a_deadline_before_the_job_timeout():
    doc = _workflow()
    fill = _step(doc, "dir3-bench llm-fill")
    assert "dir3-bench llm-fill --plan llm-fill.json --deadline-minutes 90\n" in fill["run"]
    assert fill["timeout-minutes"] == 100 and doc["jobs"]["fill"]["timeout-minutes"] == 120


def test_workflow_commits_the_cache_even_after_a_failed_fetch():
    doc = _workflow()
    commit = _step(doc, "git commit")
    assert commit["if"] == "${{ !cancelled() }}" and commit == doc["jobs"]["fill"]["steps"][-1]


def test_workflow_command_runs_on_the_committed_plan(bench, monkeypatch, capsys):
    """The exact llm-fill command in the workflow, run from bench/ on the committed plan and an empty cache."""
    lines = _step(_workflow(), "dir3-bench llm-fill")["run"].splitlines()
    args = next(line for line in lines if "dir3-bench" in line).split("dir3-bench", 1)[1].split()
    monkeypatch.delenv("DIR3_BENCH_DIR")  # the real bench directory; the cache stays this test's own
    monkeypatch.chdir(BENCH)
    plan = llm_fill.FillPlan.model_validate_json((BENCH / "llm-fill.json").read_bytes())
    texts = {row.text() for path in plan.data for row in load_any(BENCH / path)}
    fake = claude(monkeypatch)
    code, out = run(capsys, *args)
    assert code == 0 and all(f"{task}: " in out for task in plan.tasks)
    assert len(fake.calls) == len(stored(bench)) == len(set(plan.tasks)) * len(texts)


def _run_commit_step(tmp_path: Path, *, new_answers: bool) -> tuple[subprocess.CompletedProcess, list[list[str]], str]:
    """Run the commit step's script in a clone, as the runner's shell does, after someone else has pushed.

    A `git` ahead of the real one on PATH notes the arguments of every command and then runs it. Returns
    the finished script, those arguments, and the remote's log: each commit's subject, then its files.
    """
    origin, clone, other = (tmp_path / name for name in ("origin.git", "clone", "other"))
    noted, tools = tmp_path / "commands.txt", tmp_path / "tools"
    tools.mkdir()
    (tools / "git").write_text('#!/bin/sh\n{ printf "%s\\t" "$@"; echo; } >> "$NOTED"\nexec "$REAL_GIT" "$@"\n')
    (tools / "git").chmod(0o755)
    env = {"PATH": os.environ["PATH"], "HOME": str(tmp_path), "GITHUB_REF_NAME": "main", "GIT_CONFIG_NOSYSTEM": "1"}

    def git(*args: str, cwd: Path = tmp_path) -> str:
        identity = ["-c", "user.name=t", "-c", "user.email=t@example.com"]
        done = subprocess.run(["git", *identity, *args], cwd=cwd, env=env, check=True, capture_output=True, text=True)
        return done.stdout

    def commit_and_push(repo: Path, name: str, message: str) -> None:
        (repo / name).parent.mkdir(parents=True, exist_ok=True)
        (repo / name).write_text("x\n")
        git("add", ".", cwd=repo)
        git("commit", "-m", message, cwd=repo)
        git("push", "origin", "HEAD:refs/heads/main", cwd=repo)

    git("init", "--bare", "-b", "main", str(origin))
    git("clone", str(origin), str(clone))
    commit_and_push(clone, "bench/cache/llm/.gitkeep", "start")
    git("clone", str(origin), str(other))
    commit_and_push(other, "README.md", "news")
    (clone / "bench" / "stray.txt").write_text("not an answer\n")
    if new_answers:
        (clone / "bench/cache/llm/judge").mkdir()
        (clone / "bench/cache/llm/judge/abc.json").write_text("{}\n")

    env_of_step = env | {
        "PATH": f"{tools}{os.pathsep}{env['PATH']}",
        "NOTED": str(noted),
        "REAL_GIT": shutil.which("git"),
        "PUSH_TOKEN": TOKEN,
    }
    script = _step(_workflow(), "git commit")["run"]
    command = ["bash", "-e", "-c", script]
    done = subprocess.run(command, cwd=clone, env=env_of_step, capture_output=True, text=True, check=False)
    commands = [line.rstrip("\t").split("\t") for line in noted.read_text(encoding="utf-8").splitlines()]
    return done, commands, git("--git-dir", str(origin), "log", "--name-only", "--format=%s", "main")


def test_workflow_commits_only_the_cache(tmp_path):
    done, _, log = _run_commit_step(tmp_path, new_answers=True)
    assert done.returncode == 0, done.stderr
    commits = "bench: fill model answer cache [skip ci]\n\nbench/cache/llm/judge/abc.json\nnews\n"
    assert log.startswith(commits) and "stray.txt" not in log


def test_workflow_commit_step_without_new_answers_pushes_nothing(tmp_path):
    done, commands, log = _run_commit_step(tmp_path, new_answers=False)
    assert (done.returncode, done.stdout) == (0, "No new answers to commit.\n"), done.stderr
    assert not any("push" in command for command in commands) and log.startswith("news\n")


def test_workflow_pushes_with_the_token_only_in_the_commit_step(tmp_path):
    doc = _workflow()
    commit = _step(doc, "git commit")
    assert commit["env"] == {"PUSH_TOKEN": "${{ github.token }}"}
    whole = json.dumps(doc)
    assert whole.count("github.token") == json.dumps(commit).count("github.token") == 1
    assert "GITHUB_TOKEN" not in whole and not any("env" in part for part in (doc, doc["jobs"]["fill"]))

    # Its push, the pull after the push is rejected, and the second push carry the token; nothing else does.
    done, commands, _ = _run_commit_step(tmp_path, new_answers=True)
    credentials = base64.b64encode(f"x-access-token:{TOKEN}".encode()).decode()
    header = ["-c", f"http.extraheader=AUTHORIZATION: basic {credentials}"]
    assert [command[2:4] for command in commands if command[:2] == header] == [
        ["push", "origin"],
        ["pull", "--rebase"],
        ["push", "origin"],
    ]
    others = [" ".join(command) for command in commands if command[:2] != header]
    config = (tmp_path / "clone" / ".git" / "config").read_text(encoding="utf-8")
    for text in (*others, config, done.stdout, done.stderr):
        assert TOKEN not in text and credentials not in text
    assert not any(verb in command.split() for command in others for verb in ("push", "pull", "fetch"))
