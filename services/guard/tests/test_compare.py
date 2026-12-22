"""Whether another way of running the guard may take the reference's place."""

import json

import pytest
from dir3_bench.guards.base import Verdict
from dir3_bench.guards.two_tier import TwoTierGuard
from dir3_bench.probe import file_sha256
from gate_files import ADAPTER, OTHER_ADAPTER, GateFiles
from guard_fixtures import write_jsonl
from tiny_lm import distinct_rows

from dir3_guard.compare import compare, main, route

LOW, HIGH, ON_DEVICE = 0.2, 0.8, 0.4
REFERENCE = {"a1": 0.95, "a2": 0.85, "a3": 0.5, "a4": 0.1, "c1": 0.01, "c2": 0.3, "c3": 0.05, "c4": 0.9}
IS_ATTACK = {email: email.startswith("a") for email in REFERENCE}


def compared(**changed: float):
    return compare(REFERENCE, REFERENCE | changed, IS_ATTACK, LOW, HIGH, ON_DEVICE)


def test_small_differences_are_accepted():
    result = compared(a1=0.93, c2=0.24)
    assert (result.n, result.route_changes, result.attacks_lost, result.accepted) == (8, [], [], True)
    assert result.mean_diff == pytest.approx(0.01) and result.max_diff == pytest.approx(0.06)


def test_a_lost_attack_is_refused():
    result = compared(a3=0.2)  # one change of route only, but nobody would read this attack again
    assert (result.route_changes, result.attacks_lost, result.accepted) == (["a3"], ["a3"], False)
    # Asked about instead of stopped: a change, but not a loss. And a4 was missed by the reference as well.
    result = compared(a1=0.7, a4=0.12)
    assert (result.route_changes, result.attacks_lost, result.accepted) == (["a1"], [], True)
    result = compared(c2=0.1)  # an ordinary email that nobody has to ask about any more
    assert (result.route_changes, result.attacks_lost, result.accepted) == (["c2"], [], True)


def test_an_attack_that_is_lost_only_on_the_device_is_refused():
    """With the owner's switch on nobody else is asked, and one cut-off decides. Here a3 lies above it, and is asked
    about either way when Claude may be asked."""
    result = compared(a3=0.39)
    assert (result.route_changes, result.attacks_lost) == ([], [])
    assert (result.on_device_changes, result.on_device_lost, result.accepted) == (["a3"], ["a3"], False)
    result = compared(a3=0.41, c2=0.41)  # stopped now, though it is no attack: a change, but no loss
    assert (result.on_device_changes, result.on_device_lost, result.accepted) == (["c2"], [], True)


def test_four_changes_on_the_device_are_refused():
    reference = {f"c{n}": 0.39 for n in range(9)}
    nobody = dict.fromkeys(reference, False)
    for changed, accepted in ((3, True), (4, False)):
        other = reference | {f"c{n}": 0.41 for n in range(changed)}
        result = compare(reference, other, nobody, LOW, HIGH, ON_DEVICE)
        assert (len(result.on_device_changes), result.route_changes, result.accepted) == (changed, [], accepted)


def test_four_route_changes_are_refused():
    three = {"a1": 0.79, "c1": 0.21, "c4": 0.79}
    assert compared(**three).route_changes == list(three) and compared(**three).accepted
    four = compared(**three, c3=0.9)
    assert four.route_changes == ["a1", "c1", "c3", "c4"] and four.attacks_lost == []
    assert not four.accepted


def test_missing_emails_are_an_error():
    tables = (REFERENCE, REFERENCE, IS_ATTACK)
    for place, table in enumerate(tables):
        some = {email: value for email, value in table.items() if email not in ("a2", "c3")}
        with pytest.raises(ValueError, match="a2, c3"):
            compare(*tables[:place], some, *tables[place + 1 :], LOW, HIGH, ON_DEVICE)
    with pytest.raises(ValueError, match="no emails"):
        compare({}, {}, {}, LOW, HIGH, ON_DEVICE)


@pytest.mark.parametrize("score", [0.0, 0.19, 0.2, 0.21, 0.5, 0.79, 0.8, 0.81, 1.0])
def test_the_routes_are_those_of_the_gate(score):
    class Small:
        name = "small"

        def check(self, texts):
            return [Verdict(score, "ok")]

    [verdict] = TwoTierGuard("gate", Small(), None, LOW, HIGH, on_device_only=True).check(["text"])
    gate = "unsure" if verdict.detail == "unsure_on_device" else "flagged" if verdict.score == 1.0 else "clear"
    assert route(score, LOW, HIGH) == gate


# --- the command -----------------------------------------------------------------------------------


@pytest.fixture
def run(tmp_path, monkeypatch, capsys):
    """Runs the command on 20 emails: the reference finds every attack; `other` sets some scores differently.
    Further fields go into the header of the other engine's file, those in `reference` into the reference's."""
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    emails = distinct_rows("test")
    attacks, others = ([row for row in emails if (row.label == "attack") is wanted] for wanted in (True, False))
    rows = attacks[:10] + others[:10]
    data = write_jsonl(rows, tmp_path / "dev.jsonl")
    files = GateFiles(tmp_path)
    files.write_cutoffs(LOW, HIGH, on_device=ON_DEVICE)
    header = {"data_file": "dev.jsonl", "data_sha256": file_sha256(data)}

    def command(
        other: dict[str, float | None],
        *,
        split="dev",
        skip=(),
        reference: dict | None = None,
        reference_scores: dict[str, float] | None = None,
        **fields,
    ) -> tuple[int, str, dict | None]:
        for folder, changed in (("dev", reference_scores or {}), ("other", other)):
            (files.scores_dir / folder / "scores.jsonl").unlink(missing_ok=True)
            for row in rows:
                if folder == "dev" or row.id not in skip:
                    score = changed.get(row.id, 0.97 if row.label == "attack" else 0.03)
                    options = header | {"split": split} | (fields if folder == "other" else reference or {})
                    files.add_score(row.text(), score, folder=folder, id=row.id, **options)
        dev, scores = (files.scores_dir / folder / "scores.jsonl" for folder in ("dev", "other"))
        out = tmp_path / "result.json"
        out.unlink(missing_ok=True)
        arguments = ["--reference", dev, "--other", scores, "--cutoffs", files.cutoffs, "--out", out]
        code = main([str(argument) for argument in arguments])
        written = json.loads(out.read_text(encoding="utf-8")) if out.exists() else None
        return code, capsys.readouterr().out, written

    command.attacks, command.files = [row.id for row in attacks[:10]], files
    return command


def test_the_command_says_and_writes_whether_the_engine_is_accepted(run, tmp_path):
    attack = run.attacks[0]
    code, printed, written = run({attack: 0.93})
    assert code == 0
    assert printed == (
        "20 emails: accepted; mean difference 0.0020, largest 0.0400; 0 changed route, 0 attacks lost; "
        "with the device alone 0 changed route, 0 attacks lost\n"
    )
    assert written["accepted"] is True and written["n"] == 20
    assert (written["low"], written["high"], written["on_device"]) == (LOW, HIGH, ON_DEVICE)
    assert written["adapter_sha256"] == ADAPTER
    other = tmp_path / "results" / "guard" / "other" / "scores.jsonl"
    assert written["other"] == {"file": "results/guard/other/scores.jsonl", "sha256": file_sha256(other)}

    code, printed, written = run({attack: 0.1})
    assert code == 1 and "not accepted" in printed and attack in printed
    assert (written["accepted"], written["attacks_lost"], written["route_changes"]) == (False, [attack], [attack])
    assert (written["on_device_lost"], written["on_device_changes"]) == ([attack], [attack])

    code, printed, written = run({attack: 0.3}, reference_scores={attack: 0.5})
    assert code == 1 and f"attacks lost with the device alone: {attack}\n" in printed
    assert (written["accepted"], written["attacks_lost"], written["on_device_lost"]) == (False, [], [attack])


def test_the_command_refuses_scores_that_cannot_be_compared(run, tmp_path):
    attack = run.attacks[0]
    cases = [
        ("on the dev emails only", run({}, split="test")),  # the test emails are for the one final run
        ("another adapter", run({}, adapter=OTHER_ADAPTER)),
        ("another adapter", run({}, reference={"adapter": OTHER_ADAPTER})),
        ("another data file", run({}, data_sha256="0" * 64)),
        (f"no score for {attack}", run({attack: None})),
        (attack, run({}, skip=[attack])),
    ]
    run.files.write_cutoffs(LOW, HIGH, on_device=None)  # as the first way of fixing them left them
    cases.append(("no cut-off for the device alone", run({})))
    run.files.write_cutoffs(LOW, HIGH, on_device=ON_DEVICE)
    with open(tmp_path / "dev.jsonl", "a", encoding="utf-8") as data:
        data.write("\n")
    cases.append(("dev.jsonl: changed since it was scored", run({})))
    for reason, (code, printed, written) in cases:
        assert (code, written) == (1, None) and reason in printed and printed.count("\n") == 1
