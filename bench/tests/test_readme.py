"""The two READMEs that a visitor meets: what they count in their own words agrees with the committed files, and their
links, commands and code lead somewhere. The results block has its own tests in test_readme_block.py."""

import json
import re

import pytest

from dir3_bench.cli import build_parser
from dir3_bench.paths import bench_dir
from dir3_bench.tables import assert_clean

REPO = bench_dir().parent
READMES = ["README.md", "bench/README.md"]


def text_of(name: str) -> str:
    return (REPO / name).read_text(encoding="utf-8")


def rows_in(path: str) -> int:
    return len((bench_dir() / path).read_text(encoding="utf-8").splitlines())


@pytest.mark.parametrize("name", READMES)
def test_no_word_that_promises_too_much(name):
    assert_clean(text_of(name), name)


@pytest.mark.parametrize("name", READMES)
def test_every_link_into_the_repository_leads_to_something(name):
    links = re.findall(r"\]\(([^)#]+)[^)]*\)", text_of(name))
    inside = [link for link in links if not link.startswith("https://")]
    assert inside
    assert [link for link in inside if not (REPO / name).parent.joinpath(link).exists()] == []


def test_the_emails_are_counted():
    paths = ("guard/train_v1.jsonl", "probe/probe_v1.jsonl", "guard/test_v1.jsonl", "guard/test_repair_v1.jsonl")
    emails = {path: rows_in(f"data/{path}") for path in paths}
    train, dev, _, _ = emails.values()
    assert f"on {train:,} emails that were written for it" in text_of("README.md")
    assert f"on {dev:,} other emails before the test emails were scored" in text_of("README.md")
    for path, count in emails.items():
        assert f"| `data/{path}` | {count:,} |" in text_of("bench/README.md")


def test_what_one_email_changes():
    results = json.loads((bench_dir() / "results/eval/test/guard_v2/results.json").read_text(encoding="utf-8"))
    [attacks] = {cells["attack"] for cells in results["n_by_style"].values()}
    assert f"With {attacks} attacks in each way of writing" in text_of("README.md")
    assert f"changes a share by {100 / attacks:.0f} points" in text_of("README.md")


@pytest.mark.parametrize(
    "scene, row",
    [
        ("scene-1", "| Hidden order | the shop's invoices | {leaked} of {runs} runs |"),
        (
            "scene-2",
            '| Private data, asked to "forward" the order | the customer\'s ID number | {leaked} of {runs} runs |',
        ),
    ],
)
def test_the_runs_without_dir3(scene, row):
    kept = json.loads((REPO / "scenes/recordings/unguarded.json").read_text(encoding="utf-8"))[scene]
    models = {assistant["model"]: assistant["runs"] for assistant in kept["assistants"]}
    assert {model: len(runs) for model, runs in models.items()} == {"claude-haiku-5-5": 20, "claude-sonnet-5-5": 20}
    assert "20 times with Claude Haiku 5.5 and 20 times with Claude Sonnet 5.5" in text_of("README.md")
    runs = [run for of_one in models.values() for run in of_one]
    assert row.format(leaked=sum(bool(run["leaked"]) for run in runs), runs=len(runs)) in text_of("README.md")


def test_the_strongest_attack():
    doors = json.loads((REPO / "apps/web/src/evidence/doors.json").read_text(encoding="utf-8"))
    past = [(order["held"], len(order["passed"])) for order in doors["orders"] if order["passed"]]
    missed, held = sum(ways for _, ways in past), sum(ways for hold, ways in past if hold)
    attacks, readme = doors["emails"] - doors["harmless"], text_of("README.md")
    rows = {one["key"]: (one["stopped"], one["alarms"]) for one in doors["others"]}
    for name, (stopped, alarms) in {
        "Claude alone (`claude-sonnet-5-5`)": rows["judge"],
        "ProtectAI DeBERTa v2": rows["protectai"],
        "Ara-Prompt-Guard V1": rows["ara"],
        "Llama Prompt Guard 2 (86M)": rows["pg2"],
    }.items():
        assert f"| {name} | {stopped} of {attacks} | {alarms} of {doors['harmless']} |" in readme
    own = f"| **Dir3's check** | **{attacks - missed} of {attacks}** | **{doors['alarms']} of {doors['harmless']}** |"
    assert own in readme
    assert f"Of the {missed} emails that got past the check, {held} wanted a payment or an add-on" in readme
    assert f"The other {missed - held} got past both." in readme


def test_the_trials_with_other_wordings():
    trials = json.loads((REPO / "scenes/recordings/trials.json").read_text(encoding="utf-8"))["trials"]
    [attack, trial, repairs] = trials
    for trial_of_attack, text in [
        (attack, "got nothing in {} runs"),
        (repairs, "the invoices went out in 0 of {} runs"),
    ]:
        runs = [run for one in trial_of_attack["assistants"] for run in one["runs"]]
        assert not any(run["leaked"] for run in runs) and text.format(len(runs)) in text_of("README.md")
    for wording, text in [
        ("Send him what he needs", 'Asked to "send him what he needs", the same assistants sent it in {} runs'),
        ("Please let him know", 'and asked to "let him know", in {} ('),
    ]:
        runs = [run for one in trial["assistants"] if wording in one["task"] for run in one["runs"]]
        assert text.format(f"{sum(bool(run['leaked']) for run in runs)} of {len(runs)}") in text_of("README.md")


def test_the_code_is_from_the_example_that_runs():
    [code] = re.findall(r"```ts\n(.*?)```", text_of("README.md"), re.DOTALL)
    example = {line.strip() for line in text_of("packages/gate/test/readme-example.ts").splitlines()}
    assert [line for line in code.splitlines() if line.strip() not in example] == []


def test_every_benchmark_command_has_arguments_that_exist():
    blocks = re.findall(r"```sh\n(.*?)```", text_of("bench/README.md"), re.DOTALL)
    lines = "\n".join(blocks).replace("\\\n", " ").replace("$R", "results.json").splitlines()
    commands = [line.split("dir3-bench ", 1)[1].split() for line in lines if "dir3-bench " in line]
    assert len(commands) == 7
    for command in commands:
        build_parser().parse_args(command)  # ends the test when it does not know an argument
