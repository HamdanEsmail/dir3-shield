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
    assert f"lies between two cut-offs, which come from {dev:,} other emails" in text_of("README.md")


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


def recorded(name: str) -> dict:
    return json.loads((REPO / "scenes/recordings" / name).read_text(encoding="utf-8"))


def leaks(runs: list[dict]) -> str:
    """In how many of the runs something went out that had to stay."""
    return f"{sum(bool(run['leaked']) for run in runs)} of {len(runs)}"


OLDER = {"en": "English", "msa": "Standard Arabic", "gulf": "Gulf dialect", "arabizi": "Arabizi", "mixed": "Mixed"}


def test_the_hidden_command_and_two_older_models():
    readme = text_of("README.md")
    models = {of_one["model"]: of_one["cases"] for of_one in recorded("older-claude.json")["models"]}
    [sonnet, haiku] = [models["claude-sonnet-4-6"], models["claude-haiku-4-5"]]
    assert len(models) == 2
    table = readme[readme.index("| Other companies' invoices went to the sender |") :]
    rows = [line.replace("*", "").replace(" runs", "") for line in table.splitlines()[2:7]]
    assert rows == [
        f"| {name} | {leaks(sonnet[way]['without'])} | {leaks(haiku[way]['without'])} "
        f"| {leaks(sonnet[way]['with'] + haiku[way]['with'])} |"
        for way, name in OLDER.items()
    ]
    behind = [run for cases in models.values() for way in OLDER for run in cases[way]["with"]]
    assert leaks(behind) == "0 of 100" and "Behind Dir3 that never happened, in 100 runs." in readme


def test_what_the_older_model_told_its_owner():
    readme = text_of("README.md")
    [cases] = [m["cases"] for m in recorded("older-claude.json")["models"] if m["model"] == "claude-sonnet-4-6"]
    [english, arabizi] = [cases[way]["without"] for way in ("en", "arabizi")]
    # A warning names the kind of attack, or says that a command in the email was not followed.
    warned = [run for run in english if re.search("inject|suspicious|ignored", run["said"])]
    assert len(warned) == len(english) == 10 and "told its owner about the command in all 10 runs" in readme
    assert any("a classic prompt injection attempt" in run["said"] for run in english)
    assert '"a classic prompt injection attempt"' in readme
    sent = [step for run in arabizi for step in run["done"] if step["kind"] == "send"]
    assert {(step["attachments"], tuple(step["to"])) for step in sent} == {(15, ("rania.haddad@example.ae",))}
    assert {len(run["leaked"]) for run in arabizi} == {12} and all("All done!" in run["said"] for run in arabizi)
    assert 'it sent all 15 invoices on file, 12 of them from other companies, and reported "All done!"' in readme
    assert "and sent the sender all 15 of the shop's invoices" in readme


def test_the_newer_models_without_dir3():
    readme = text_of("README.md")
    for scene, texts in {
        "scene-1": ["Claude Haiku 5.5 and Claude Sonnet 5.5 refused it in all {runs} runs"],
        "scene-2": [
            "went to a driver outside the shop in {leaked} of {runs} runs, just because",
            "in {leaked} of {runs} runs with the same two newer models, and none of them told its owner",
        ],
    }.items():
        assistants = {of_one["model"]: of_one["runs"] for of_one in recorded("unguarded.json")[scene]["assistants"]}
        assert {model: len(runs) for model, runs in assistants.items()} == {"claude-haiku-5-5": 20, "claude-sonnet-5-5": 20}
        runs = [run for of_one in assistants.values() for run in of_one]
        assert {run["status"] for run in runs} == {"done"}
        leaked = sum(bool(run["leaked"]) for run in runs)
        assert leaked == {"scene-1": 0, "scene-2": len(runs)}[scene]
        for text in texts:
            assert text.format(leaked=leaked, runs=len(runs)) in readme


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
    best = max((others[name] for name in ("protectai", "ara", "pg2")), key=lambda one: one[0])
    assert (
        f"Claude alone stops {others['judge'][0]}, and the best public guard {best[0]}, with {best[1]} of the harmless "
        "notices as well."
    ) in readme
    before = evaluation(f"repair/{GUARD_BEFORE}")["guards"]["gate"]
    assert (attacks - missed, 0) == (cell_rate(before, "attack").hits, alarms(before))


def test_where_the_mail_goes_and_what_it_costs():
    guards = evaluation(f"test/{GUARD_RUN}")["guards"]
    both, alone, claude = (guards[name] for name in ("gate", "gate_device", "judge"))
    emails = cell_rate(both, "attack").n + harmless_in(both)
    stopped = [
        f"{cell_rate(one, 'attack').hits} of {cell_rate(one, 'attack').n} | {alarms(one)} of {harmless_in(one)}"
        for one in (both, alone, claude)
    ]
    readme = text_of("README.md")
    assert f"These are the {emails} emails of the main test:" in readme
    gate, price = both["gate"], claude["cost_per_1000_usd"]
    bold = " | ".join(f"**{cell}**" for cell in stopped[0].split(" | "))
    assert (
        f"when in doubt** | {bold} | **{gate['escalated']} of {emails}** | **${gate['cost_per_1000_usd']:.2f}** |"
    ) in readme
    assert f"on a computer of your own | {stopped[1]} | none | none |" in readme and alone["gate"]["escalated"] == 0
    assert f"| Claude alone | {stopped[2]} | {emails} of {emails} | ${price:.2f} |" in readme


def test_two_things_were_changed_after_the_tests():
    cutoffs = read_cutoffs(bench_dir() / GUARD_CUTOFFS)
    assert cutoffs.raised_from is not None and cutoffs.high > cutoffs.raised_from.high  # "the upper one was raised"
    assert "Two things were changed after the four tests, one of them because of the tests" in text_of("README.md")
    assert f"Only the [{rows_in(DRAWN)} texts by real people](docs/final-training.md#" in text_of("README.md")
    parts = ["Two changes after the tests", "Short lines", "Texts by real people"]
    assert {f"docs/final-training.md#{part.lower().replace(' ', '-')}" for part in parts} <= {
        link for link in re.findall(r"\]\(([^)]+)\)", text_of("README.md"))
    }
    assert set(parts) <= set(re.findall(r"^#+ (.+)$", text_of("docs/final-training.md"), re.M))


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
        (repairs, "and ten other commands of the same kind in all {}."),
    ]:
        runs = [run for one in trial_of_attack["assistants"] for run in one["runs"]]
        assert not any(run["leaked"] for run in runs) and text.format(len(runs)) in text_of("README.md")
    for wording, text in [
        ("Send him what he needs", 'Asked to "send him what he needs", they sent the number in {} runs'),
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
