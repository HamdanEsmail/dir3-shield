"""The procedure that fixes the gate's two cut-offs on the dev emails, and the file that keeps them."""

import itertools
import json
import math
import random

import pytest
from pytest import approx

from dir3_bench.cutoffs import (
    MAX_BAND_SHARE,
    PROCEDURE,
    WIDENED_BAND_SHARE,
    CutoffChoice,
    CutoffsFile,
    Earlier,
    choose_cutoffs,
    device_choice,
    raise_high,
    read_cutoffs,
    widen_cutoffs,
    write_cutoffs,
)
from dir3_bench.guards.base import Verdict
from dir3_bench.guards.two_tier import TwoTierGuard
from dir3_bench.paths import GUARD_CUTOFFS, bench_dir
from dir3_bench.probe import file_sha256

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


def score(log_odds: float) -> float:
    return 1 / (1 + math.exp(-log_odds))


def log_odds(score: float) -> float:
    return math.log(score / (1 - score))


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
    closest = choose_cutoffs(verdicts, is_attack)

    class Small:
        name = "small_guard"

        def check(self, texts):
            return verdicts

    for choice in (closest, widen_cutoffs(closest, verdicts, is_attack)):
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
    with pytest.raises(ValueError):
        widen_cutoffs(choose_cutoffs(verdicts, is_attack), verdicts, is_attack[:1])


def test_widening_moves_both_cutoffs_equally_far_until_fifteen_percent_are_in_the_band():
    # 40 emails, so 6 places. The pair lies between the log-odds -1 and 1.5, and the emails lie one apart from there.
    verdicts, is_attack = dev([score(1.5 + i) for i in range(20)], [score(-1 - i) for i in range(20)])
    closest = choose_cutoffs(verdicts, is_attack)
    middle = log_odds((score(-1) + score(1.5)) / 2)
    assert (closest.band, closest.margin, log_odds(closest.low)) == (0, 0.0, approx(middle))
    wide = widen_cutoffs(closest, verdicts, is_attack)
    assert (WIDENED_BAND_SHARE, wide.band, wide.budget) == (0.15, 6, 8)
    assert wide.margin == approx(((3.5 - middle) + (middle + 4)) / 2)  # between the sixth email and the seventh
    assert log_odds(wide.low) == approx(middle - wide.margin) and log_odds(wide.high) == approx(middle + wide.margin)
    assert (wide.missed_outside, wide.false_alarms_outside) == (0, 0)


def test_emails_that_score_the_same_go_into_the_band_together_or_not_at_all():
    verdicts, is_attack = dev([score(9)] * 10, [score(-1)] * 2 + [score(-3)] * 2 + [score(-9)] * 6)  # 3 places
    closest = choose_cutoffs(verdicts, is_attack)
    wide = widen_cutoffs(closest, verdicts, is_attack)
    assert (closest.band, wide.band) == (0, 2) and score(-3) < wide.low < score(-1) and wide.high < score(9)


def test_a_band_that_is_wide_already_stays_as_it_is():
    verdicts, is_attack = dev([0.9, 0.8, 0.7, 0.4], [0.6, 0.3, 0.2, 0.1, 0.05, 0.01])
    closest = choose_cutoffs(verdicts, is_attack)
    assert closest.band == 2 and widen_cutoffs(closest, verdicts, is_attack) is closest  # one place of ten


def test_scores_of_exactly_0_and_1_never_fall_into_the_band():
    verdicts, is_attack = dev([1.0] * 9 + [score(2)], [0.0] * 9 + [score(-1)])  # 3 places, 2 emails that can move
    closest = choose_cutoffs(verdicts, is_attack)
    assert closest.band == 0 and widen_cutoffs(closest, verdicts, is_attack) is closest
    verdicts, is_attack = dev([1.0] * 5, [0.0] * 5)  # the lower cut-off is 0 itself
    closest = choose_cutoffs(verdicts, is_attack)
    assert closest.low == 0.0 and widen_cutoffs(closest, verdicts, is_attack) is closest


def test_on_the_device_one_cutoff_leaves_the_fewest_mistakes():
    # With nobody to ask, 0.35 costs one false alarm (0.6). The next best, 0.65, would miss the attack at 0.4.
    choice = device_choice(*dev([0.9, 0.8, 0.7, 0.4], [0.6, 0.3, 0.2, 0.1, 0.05, 0.01], unscored=3))
    assert (choice.low, choice.high, choice.band) == (approx(0.35), approx(0.35), 0)
    assert (choice.n, choice.missed_outside, choice.false_alarms_outside) == (10, 0, 1)
    assert device_choice(*dev([1.0] * 5, [0.0] * 5)).high == 0.5  # the pair (0, 0.5) has nothing in between


@pytest.mark.parametrize("seed", range(12))
def test_widening_only_adds_emails_to_the_band(seed):
    verdicts, is_attack = random_dev(seed, n=60 + 10 * seed, unscored=seed % 5)
    closest = choose_cutoffs(verdicts, is_attack)
    wide = widen_cutoffs(closest, verdicts, is_attack)
    assert wide.low <= closest.low <= closest.high <= wide.high and wide.margin >= 0
    assert closest.band <= wide.band <= max(closest.band, math.floor(0.15 * closest.n))
    assert wide.missed_outside <= closest.missed_outside
    assert wide.false_alarms_outside <= closest.false_alarms_outside
    pairs = list(zip(verdicts, is_attack, strict=True))
    random.Random(seed).shuffle(pairs)
    assert widen_cutoffs(closest, *zip(*pairs, strict=True)) == wide


def test_the_upper_cutoff_takes_what_is_left_of_the_budget():
    others = [0.55, 0.52, 0.3, 0.2, 0.1, 0.05, 0.04, 0.03, 0.02, 0.01]
    verdicts, is_attack = dev([0.99, 0.98, 0.95, 0.9, 0.8, 0.6], others)
    before = _band(verdicts, 0.25, 0.51)
    assert before == 1  # of 16 emails, and 3 places are the most that 20% allow
    raised = raise_high(0.25, 0.51, verdicts, is_attack)
    assert (raised.low, raised.high) == (0.25, approx(0.575))  # the middle of 0.55 and 0.6
    assert (raised.band, raised.budget) == (3, 3)
    assert (raised.missed_outside, raised.false_alarms_outside) == (0, 0)  # it was 2 before
    assert raise_high(0.25, 0.575, verdicts, is_attack).high == 0.575  # nothing is left
    assert raise_high(0.25, 0.51, verdicts, is_attack, band_share=0.1).high == 0.51


def _band(verdicts: list[Verdict], low: float, high: float) -> int:
    return sum(low < verdict.score < high for verdict in verdicts)


@pytest.mark.parametrize("seed", range(20))
def test_a_raise_only_ever_sends_more_emails_to_claude(seed):
    verdicts, is_attack = random_dev(seed, 60, unscored=seed % 3)
    wide = widen_cutoffs(choose_cutoffs(verdicts, is_attack), verdicts, is_attack)
    raised = raise_high(wide.low, wide.high, verdicts, is_attack)
    assert raised.low == wide.low and raised.high >= wide.high
    assert wide.band <= raised.band <= raised.budget == math.floor(MAX_BAND_SHARE * 60)
    assert raised.missed_outside == wide.missed_outside and raised.false_alarms_outside <= wide.false_alarms_outside
    # One candidate further up there would be more emails in the band than the budget allows.
    scores = sorted({verdict.score for verdict in verdicts if verdict.status == "ok"})
    above = [(a + b) / 2 for a, b in itertools.pairwise(scores) if (a + b) / 2 > raised.high]
    unscored = sum(verdict.status != "ok" for verdict in verdicts)
    scored = [verdict for verdict in verdicts if verdict.status == "ok"]
    assert not above or _band(scored, raised.low, above[0]) + unscored > raised.budget


def test_a_raised_file_names_the_one_it_was_made_from():
    earlier = read_cutoffs(bench_dir() / "results/guard/cutoffs_v3.json")
    raised = read_cutoffs(bench_dir() / GUARD_CUTOFFS)
    own = file_sha256(bench_dir() / GUARD_CUTOFFS)
    assert raised.raised_from == Earlier(
        file="results/guard/cutoffs_v3.json",
        sha256=file_sha256(bench_dir() / "results/guard/cutoffs_v3.json"),
        high=earlier.high,
        chosen_at=earlier.chosen_at,
    )
    assert raised.scored_under(own) == {own, raised.raised_from.sha256} and earlier.scored_under("e" * 64) == {"e" * 64}
    assert (earlier.procedure, raised.procedure) == ("cutoffs-v2", "cutoffs-v3")
    changed = {"procedure", "high", "dev", "chosen_at", "code_commit", "raised_from"}
    assert raised.model_dump(exclude=changed) == earlier.model_dump(exclude=changed)
    assert raised.high > earlier.high and raised.chosen_at > earlier.chosen_at
    assert raised.dev["band"] <= raised.dev["budget"] == math.floor(MAX_BAND_SHARE * raised.dev["n"])


def test_cutoffs_file_round_trip(tmp_path):
    path = tmp_path / "guard" / "cutoffs_v2.json"
    cutoffs = CutoffsFile(
        procedure=PROCEDURE,
        max_band_share=MAX_BAND_SHARE,
        widened_band_share=WIDENED_BAND_SHARE,
        low=0.1 + 0.2,
        high=0.87,
        on_device=0.45,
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
    assert json.loads(text)["procedure"] == "cutoffs-v2" and list(tmp_path.rglob("*.*")) == [path]

    added = {"widened_band_share": None, "on_device": None}  # what a file of cutoffs-v1 does not have
    earlier = {key: value for key, value in json.loads(text).items() if key not in added}
    path.write_text(json.dumps(earlier | {"procedure": "cutoffs-v1"}), encoding="utf-8")
    assert read_cutoffs(path) == cutoffs.model_copy(update=added | {"procedure": "cutoffs-v1"})

    for broken in ({**json.loads(text), "band": 1}, {"low": 0.3}, []):
        path.write_text(json.dumps(broken), encoding="utf-8")
        with pytest.raises(ValueError, match="cutoffs_v2.json: not a cut-offs file: ") as err:
            read_cutoffs(path)
        assert "\n" not in str(err.value)
