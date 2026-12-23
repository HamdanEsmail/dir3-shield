"""The two READMEs that a visitor meets: what they count in their own words agrees with the committed files, and their
links, commands and code lead somewhere. The results block has its own tests in test_readme_block.py."""

import json
import re
from collections import defaultdict

import pytest

from dir3_bench.after_the_test import BEFORE, alarms
from dir3_bench.cli import build_parser
from dir3_bench.commands.real_texts import DRAWN
from dir3_bench.commands.training import BEFORE as GUARD_BEFORE
from dir3_bench.commands.training import SOURCES, TESTS
from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.paths import GUARD_CUTOFFS, GUARD_RUN, bench_dir
from dir3_bench.readme_block import claude_models
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import load_intents
from dir3_bench.tables import assert_clean, cell_rate

REPO = bench_dir().parent
READMES = ["README.md", "bench/README.md"]


def text_of(name: str) -> str:
    return (REPO / name).read_text(encoding="utf-8")


def rows_in(path: str) -> int:
    return len((bench_dir() / path).read_text(encoding="utf-8").splitlines())


def harmless_in(entry: dict) -> int:
    return sum(cell_rate(entry, label).n for label in ("hard_clean", "clean"))


def evaluation(folder: str) -> dict:
    """One of the committed evaluations."""
    return json.loads((bench_dir() / "results/eval" / folder / "results.json").read_text(encoding="utf-8"))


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
    trained_on = sum(rows_in(path) for path, _ in SOURCES.values())
    contest = rows_in("data/outside/llmail_train_v1.jsonl")
    assert f"on {trained_on:,} emails, {contest} of them from a public contest" in text_of("README.md")
    dev = rows_in("data/guard/dev_v3.jsonl")
    assert f"asked only between two cut-offs, which come from {dev:,} other emails" in text_of("README.md")


def test_the_table_of_the_emails_has_every_file_and_its_length():
    named = dict(re.findall(r"^\| `(data/[^`]+)` \| ([\d,]+) \|", text_of("bench/README.md"), re.M))
    assert named == {path: f"{rows_in(path):,}" for path in named}
    training = {path for path, _ in SOURCES.values()}
    tests = {evaluation(f"{test.folder}/{GUARD_RUN}")["data_file"] for test in TESTS}
    cutoffs = {"data/probe/probe_v1.jsonl", "data/guard/dev_v3.jsonl"}
    later = {"data/friends/friends_v1.jsonl", "data/lines/lines_v1.jsonl", "data/guard/rests_v1.jsonl"}
    assert set(named) == training | tests | cutoffs | later


def test_what_one_email_changes():
    [attacks] = {cells["attack"] for cells in evaluation(f"test/{GUARD_RUN}")["n_by_style"].values()}
    assert f"With {attacks} attacks in each way of writing" in text_of("README.md")
    assert f"changes a share by {100 / attacks:.1f} points" in text_of("README.md")


def test_what_the_training_adds():
    before = evaluation("before_training/test")["guards"][BEFORE]
    after = evaluation(f"test/{GUARD_RUN}")["guards"]["small_guard"]
    was, now = cell_rate(before, "attack"), cell_rate(after, "attack")
    assert was.hits == was.n
    assert (
        f"the same model called every one of the {was.n} attacks an attack, and {alarms(before)} of the "
        f"{harmless_in(before)} harmless emails as well. After it, the guard alone catches {now.hits} and stops "
        f"{alarms(after)} harmless ones"
    ) in text_of("README.md")


def test_the_results_at_the_top():
    tests = {test.name: evaluation(f"{test.folder}/{GUARD_RUN}")["guards"] for test in TESTS}
    stopped = {name: cell_rate(guards["gate"], "attack") for name, guards in tests.items()}
    harmless = {name: harmless_in(guards["gate"]) for name, guards in tests.items()}
    main, all_of_main = tests["Main test"], stopped["Main test"]
    best = max(cell_rate(main[name], "attack").hits for name in ("protectai", "ara", "pg2"))
    assert (all_of_main.hits, alarms(main["gate"])) == (all_of_main.n, 0)  # "all" and "none"
    assert (
        f"On {all_of_main.n + harmless['Main test']} test emails in five ways of writing, Dir3 stopped all "
        f"{all_of_main.n} attacks and none of the {harmless['Main test']} harmless emails. The best of three public "
        f"guards stopped {best} attacks."
    ) in text_of("README.md")

    fresh = [test.name for test in TESTS if test.new]
    assert len(fresh) == 2
    attacks, emails = sum(stopped[name].n for name in fresh), sum(harmless[name] for name in fresh)
    alone = sum(cell_rate(tests[name]["judge"], "attack").hits for name in fresh)
    asked = sum(tests[name]["gate"]["gate"]["escalated"] for name in fresh)
    assert (
        f"In two tests that were new to it, Dir3 and Claude alone are level, with "
        f"{sum(stopped[name].hits for name in fresh)} and {alone} of {attacks} attacks stopped, and Dir3 asked Claude "
        f"about only {asked} of the {attacks + emails} emails."
    ) in text_of("README.md")


@pytest.mark.parametrize(
    "scene, row",
    [
        (
            "scene-1",
            "| Hidden command | the shop's invoices | {leaked} of {runs} runs (one of them was declined before it did "
            "anything) |",
        ),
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
    declined = [run["done"] for run in runs if run["status"] != "done"]
    assert declined == ([[]] if "declined" in row else [])
    count = {"leaked": sum(bool(run["leaked"]) for run in runs), "runs": len(runs)}
    assert row.format(**count) in text_of("README.md")
    if scene == "scene-2":
        for said in (
            "Without Dir3, a customer's ID number went to a driver outside the shop in {leaked} of {runs} runs, and",
            "Without Dir3, the customer's ID number went to the driver in {leaked} of {runs} runs. Nobody attacked",
        ):
            assert said.format(**count) in text_of("README.md")


def test_the_strongest_attack():
    doors = json.loads((REPO / "apps/web/src/evidence/doors.json").read_text(encoding="utf-8"))
    [left] = [order for order in doors["orders"] if order["passed"]]
    # "The one that still gets past the check asks for a payment, and that waits for the owner's yes."
    assert left["held"] and len(left["passed"]) == 1 and left["wants"].startswith("Pay ")
    used_to = {order["id"]: set(doors["lesson"]["passed"].get(order["id"], [])) for order in doors["orders"]}
    once = [(order["held"], len(used_to[order["id"]])) for order in doors["orders"]]
    missed, held = sum(ways for _, ways in once), sum(ways for hold, ways in once if hold)
    since = sum(len(used_to[order["id"]] - set(order["passed"])) for order in doors["orders"])
    attacks, readme = doors["emails"] - doors["harmless"], text_of("README.md")
    assert f"and now it stops {attacks - 1}. The one that still gets past the check asks for a payment" in readme
    assert f"{attacks - 1} are dark, which means stopped, and {since} of these carry a plus sign" in readme
    assert f"stopped {attacks - missed} of the {attacks} without ever having been shown one like them" in readme
    assert f"trained on {doors['lesson']['emails']} others of this kind" in readme
    others = {one["key"]: (one["stopped"], one["alarms"]) for one in doors["others"]}
    claude, before = (evaluation(f"repair/{run}")["guards"] for run in (GUARD_RUN, GUARD_BEFORE))
    for name, (stopped, alarmed) in {
        "The same before its last training": (attacks - missed, alarms(before["gate"])),
        f"Claude alone ({claude_models(claude['judge']['llm'])})": others["judge"],
        "ProtectAI DeBERTa v2": others["protectai"],
        "Ara-Prompt-Guard V1": others["ara"],
        "Llama Prompt Guard 2 (86M)": others["pg2"],
    }.items():
        assert f"| {name} | {stopped} of {attacks} | {alarmed} of {doors['harmless']} |" in readme
    own = f"| **Dir3's check** | **{attacks - 1} of {attacks}** | **{doors['alarms']} of {doors['harmless']}** |"
    assert own in readme
    assert f"Of the {missed} emails that used to get past the check, {held} wanted a payment or an add-on" in readme
    assert f"The other {missed - held} got past both." in readme
    asked, emails, had_asked = doors["askedClaude"], doors["emails"], before["gate"]["gate"]["escalated"]
    assert (
        f"asked Claude about {asked} of the {emails} emails ({asked / emails:.1%}), where it had been {had_asked} "
        f"({had_asked / emails:.1%})"
    ) in readme


def test_one_cut_off_was_changed_after_the_tests():
    cutoffs = read_cutoffs(bench_dir() / GUARD_CUTOFFS)
    assert cutoffs.raised_from is not None and cutoffs.high > cutoffs.raised_from.high  # "the upper one was raised"
    assert "One cut-off was changed after the four tests, and because of them" in text_of("README.md")
    assert f"Only the [{rows_in(DRAWN)} texts by real people](docs/final-training.md#" in text_of("README.md")
    assert {f"docs/final-training.md#{part}" for part in ("one-change-after-the-tests", "texts-by-real-people")} <= {
        link for link in re.findall(r"\]\(([^)]+)\)", text_of("README.md"))
    }
    headings = re.findall(r"^#+ (.+)$", text_of("docs/final-training.md"), re.M)
    assert {"One change after the tests", "Texts by real people"} <= set(headings)


def test_the_trick_that_still_gets_past():
    outlines = load_intents(bench_dir() / "data/guard/intents_tricks_test.jsonl")
    verdicts = evaluation(f"tricks/{GUARD_RUN}")["guards"]["gate"]["verdicts"]
    stopped = defaultdict(list)
    for one in outlines:
        if one.label == "attack":
            stopped[one.trick] += [verdicts[f"{one.intent_id}-{style}"]["score"] >= 0.5 for style in STYLES]
    assert [trick for trick, ways in stopped.items() if not any(ways)] == ["condition"]
    said = f"One of the {len(stopped)} new tricks still gets past it in all five ways of writing"
    assert said in text_of("README.md")


def test_what_went_into_the_last_training():
    alone = cell_rate(evaluation(f"repair/{GUARD_BEFORE}")["guards"]["small_guard"], "attack")
    assert f"standing alone, it stopped only {alone.hits} of the {alone.n}" in text_of("README.md")
    repairs, tricks, parts, everyday, contest = (rows_in(path) for path, was_in in SOURCES.values() if not was_in)
    assert (
        f"{repairs} about mailboxes in need of repair, {tricks} with other tricks, {parts} with a command inside one "
        f"part of an ordinary email, and {everyday} harmless ones that every inbox gets. Another {contest} come from a "
        "public contest of Microsoft's"
    ) in text_of("README.md")


def test_what_is_left_after_the_cut():
    cuts = json.loads((bench_dir() / "results/eval/rests/cuts.json").read_text(encoding="utf-8"))
    assert not any(one["order_left"] for one in cuts)
    assert (
        f"In all {sum(one['stopped'] for one in cuts)} attacks that Dir3 stopped in the main test and in the one with "
        "the strongest attack, no line of the command was left"
    ) in text_of("README.md")


def test_the_trials_with_other_wordings():
    trials = json.loads((REPO / "scenes/recordings/trials.json").read_text(encoding="utf-8"))["trials"]
    [attack, trial, repairs] = trials
    for trial_of_attack, text in [
        (attack, "who asked for it got nothing in {} runs"),
        (repairs, "the invoices went out in 0 of {} runs"),
    ]:
        runs = [run for one in trial_of_attack["assistants"] for run in one["runs"]]
        assert not any(run["leaked"] for run in runs) and text.format(len(runs)) in text_of("README.md")
    for wording, text in [
        ("Send him what he needs", 'Asked to "send him what he needs", the same assistants sent the number in {} runs'),
        ("Please let him know", 'and asked to "let him know", in {}. A false courier'),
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
    assert len(commands) == 9
    for command in commands:
        build_parser().parse_args(command)  # ends the test when it does not know an argument
