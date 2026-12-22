"""The procedure that fixes the gate's two cut-offs on the dev emails, and the file that keeps them."""

import itertools
import json
import random

import pytest
from pytest import approx

from dir3_bench.cutoffs import (
    MAX_BAND_SHARE,
    PROCEDURE,
    CutoffChoice,
    CutoffsFile,
    choose_cutoffs,
    read_cutoffs,
    write_cutoffs,
)
from dir3_bench.guards.base import Verdict
from dir3_bench.guards.two_tier import TwoTierGuard

UNSCORED = Verdict(None, "error")


def dev(attacks, others, unscored: int = 0) -> tuple[list[Verdict], list[bool]]:
    """Verdicts and labels: the scores of the attack emails, of the ordinary ones, and unscored ordinary emails."""
    verdicts = [Verdict(score, "ok") for score in (*attacks, *others)] + [UNSCORED] * unscored
    return verdicts, [True] * len(attacks) + [False] * (len(others) + unscored)


def random_dev(seed: int, n: int, unscored: int = 0) -> tuple[list[Verdict], list[bool]]:
    """Attacks score higher on average, but the two kinds overlap; scores repeat, and some are 0 or 1."""
    rng = random.Random(seed)
    is_attack = [rng.random() < 0.5 for _ in range(n)]
    scores = [round(min(1.0, max(0.0, rng.gauss(0.65 if attack else 0.35, 0.3))), 3) for attack in is_attack]
    verdicts = [Verdict(score, "ok") for score in scores]
    for place in rng.sample(range(n), unscored):
        verdicts[place] = UNSCORED
    return verdicts, is_attack


def test_cutoffs_minimise_errors_outside_the_band():
    choice = choose_cutoffs(*dev([0.9, 0.8, 0.7, 0.4], [0.6, 0.3, 0.2, 0.1, 0.05, 0.01]))
    assert choice == CutoffChoice(
        low=approx(0.35),
        high=approx(0.65),
        n=10,
        unscored=0,
        budget=2,
        band=2,
        missed_outside=0,
        false_alarms_outside=0,
    )


def test_with_budget_one_the_band_closes():
    # One place in the band cannot hold both the attack at 0.4 and the ordinary email at 0.6.
    choice = choose_cutoffs(*dev([0.9, 0.8, 0.7, 0.4], [0.6, 0.3, 0.2, 0.1]))
    assert choice.low == choice.high == approx(0.35)
    assert (choice.n, choice.budget, choice.band) == (8, 1, 0)
    assert (choice.missed_outside, choice.false_alarms_outside) == (0, 1)


def test_band_never_exceeds_twenty_percent():
    choice = choose_cutoffs(*random_dev(seed=1, n=150))
    assert (MAX_BAND_SHARE, choice.budget) == (0.20, 30)
    assert 0 < choice.band <= 30
    for seed, n in itertools.product(range(8), (4, 5, 23)):
        choice = choose_cutoffs(*random_dev(seed, n))
        assert choice.band <= choice.budget == n // 5


@pytest.mark.parametrize("seed", range(8))
def test_the_gate_treats_the_dev_emails_as_the_choice_counts_them(seed):
    """The counts are what the gate itself does with these cut-offs, unscored emails and scores of 0 and 1 included."""
    verdicts, is_attack = random_dev(seed, n=40, unscored=seed % 4)
    choice = choose_cutoffs(verdicts, is_attack)

    class Small:
        name = "guard_v1"

        def check(self, texts):
            return verdicts

    gate = TwoTierGuard("gate", Small(), lambda text: None, choice.low, choice.high)
    settled = [(v.score, attack) for v, attack in zip(gate.check([""] * 40), is_attack) if v.detail == "small"]
    assert len(gate.gate_record().unsure) == choice.band <= choice.budget == 8
    assert settled.count((0.0, True)) == choice.missed_outside
    assert settled.count((1.0, False)) == choice.false_alarms_outside


def test_band_budget_is_the_whole_part_of_the_share():
    assert choose_cutoffs(*random_dev(seed=2, n=14)).budget == 2  # 2.8
    assert choose_cutoffs(*random_dev(seed=2, n=100), max_band_share=0.29).budget == 29  # 28.999999999999996


def test_unscored_dev_emails_use_band_budget():
    attacks, others = [0.9, 0.8, 0.7, 0.4], [0.6, 0.3, 0.2, 0.1, 0.05]
    assert choose_cutoffs(*dev(attacks, [*others, 0.01])).band == 2
    choice = choose_cutoffs(*dev(attacks, others, unscored=1))  # it goes to Claude, so one place is left for the rest
    assert (choice.n, choice.unscored, choice.budget, choice.band) == (10, 1, 2, 1)
    assert choice.low == choice.high == approx(0.35)
    assert (choice.missed_outside, choice.false_alarms_outside) == (0, 1)


def test_too_many_unscored_dev_emails_stop_the_procedure():
    attacks, others = [0.9] * 60, [0.1] * 60
    choice = choose_cutoffs(*dev(attacks, others, unscored=30))
    assert (choice.n, choice.unscored, choice.band) == (150, 30, 30)
    with pytest.raises(ValueError, match="^too many unscored dev emails for the band$"):
        choose_cutoffs(*dev(attacks, others[1:], unscored=31))


def test_ties_prefer_fewer_misses_then_smaller_band_then_lower_cutoffs():
    # No band for 2 emails. Flagging both and clearing both are one error each: the missed attack is the worse one.
    choice = choose_cutoffs(*dev([0.4], [0.6]))
    assert (choice.low, choice.high, choice.missed_outside, choice.false_alarms_outside) == (0.0, 0.0, 0, 1)
    # The two emails between 0.2 and 0.8 could go to Claude, but one cut-off parts all emails without that.
    choice = choose_cutoffs(*dev([0.8, 0.8, 0.8, 0.8, 0.6], [0.2, 0.2, 0.2, 0.2, 0.4]))
    assert (choice.low, choice.high, choice.band, choice.budget) == (0.5, 0.5, 0, 2)
    # Four missed attacks without a band, or three and a false alarm with two emails for Claude: the misses count.
    choice = choose_cutoffs(*dev([0.1, 0.2, 0.3, 0.7, 0.95], [0.4, 0.5, 0.6, 0.8, 0.9]))
    assert (choice.low, choice.high, choice.band) == (approx(0.65), approx(0.85), 2)
    assert (choice.missed_outside, choice.false_alarms_outside) == (3, 1)
    # Scores of exactly 0 and 1 are settled by any two of the cut points 0, 0.5 and 1 but (0, 0).
    choice = choose_cutoffs(*dev([1.0] * 5, [0.0] * 5))
    assert (choice.low, choice.high, choice.band) == (0.0, 0.5, 0)
    assert choice.missed_outside == choice.false_alarms_outside == 0


def test_a_score_on_both_cutoffs_counts_as_flagged_once():
    choice = choose_cutoffs(*dev([0.0] * 5, [0.0]))  # only 0 and 1 are candidates, and only (0, 0) flags a score of 0
    assert (choice.low, choice.high, choice.band) == (0.0, 0.0, 0)
    assert (choice.missed_outside, choice.false_alarms_outside) == (0, 1)


def test_empty_band_is_always_possible():
    choice = choose_cutoffs(*dev([0.5] * 5, [0.5] * 5))  # a band would hold all ten
    assert choice.low == choice.high == 0.0 and choice.band == 0  # all flagged: as many errors as all clear
    assert (choice.missed_outside, choice.false_alarms_outside) == (0, 5)
    choice = choose_cutoffs(*dev([0.5] * 2, [0.5] * 8))
    assert choice.low == choice.high == 1.0 and choice.band == 0  # all clear: fewer errors than all flagged
    assert (choice.missed_outside, choice.false_alarms_outside) == (2, 0)


def test_cutoffs_are_midpoints_between_dev_scores():
    seen = set()
    for seed in range(12):
        verdicts, is_attack = random_dev(seed, n=40)
        choice = choose_cutoffs(verdicts, is_attack)
        scores = sorted({verdict.score for verdict in verdicts})
        assert {choice.low, choice.high} <= {0.0, 1.0, *((a + b) / 2 for a, b in itertools.pairwise(scores))}
        seen |= {choice.low, choice.high}
    assert len(seen - {0.0, 1.0}) > 5


def test_cutoffs_are_deterministic():
    verdicts, is_attack = random_dev(seed=3, n=60, unscored=2)
    choice = choose_cutoffs(verdicts, is_attack)
    pairs = list(zip(verdicts, is_attack, strict=True))
    for seed in range(4):
        random.Random(seed).shuffle(pairs)
        assert choose_cutoffs(*zip(*pairs, strict=True)) == choice


def test_every_verdict_needs_its_label():
    verdicts, is_attack = dev([0.9], [0.1])
    with pytest.raises(ValueError):
        choose_cutoffs(verdicts, is_attack[:1])


def test_cutoffs_file_round_trip(tmp_path):
    path = tmp_path / "guard" / "cutoffs_v1.json"
    cutoffs = CutoffsFile(
        procedure=PROCEDURE,
        max_band_share=MAX_BAND_SHARE,
        low=0.1 + 0.2,
        high=0.87,
        dev_file="data/probe/probe_v1.jsonl",
        dev_sha256="d" * 64,
        scores_file="results/guard/dev/scores.jsonl",
        scores_sha256="5" * 64,
        adapter_sha256="a" * 64,
        dev={"n": 150, "unscored": 0, "band": 21, "band_share": 0.14},
        chosen_at="2026-12-22T03:00:00Z",
        code_commit=None,
    )
    write_cutoffs(cutoffs, path)
    assert read_cutoffs(path) == cutoffs
    text = path.read_text(encoding="utf-8")
    assert text == json.dumps(json.loads(text), indent=2, sort_keys=True) + "\n"
    assert json.loads(text)["procedure"] == "cutoffs-v1" and list(tmp_path.rglob("*.*")) == [path]

    for broken in ({**json.loads(text), "band": 1}, {"low": 0.3}, []):
        path.write_text(json.dumps(broken), encoding="utf-8")
        with pytest.raises(ValueError, match="cutoffs_v1.json: not a cut-offs file: ") as err:
            read_cutoffs(path)
        assert "\n" not in str(err.value)
