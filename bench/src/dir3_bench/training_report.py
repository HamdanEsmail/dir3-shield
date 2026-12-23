"""The report on the last training: the same tests, read by the guard before it and by the guard after it.

Every test is a pair of evaluation documents about the same emails. What went into the training comes from the data
files and the two run records, the order of the steps from the time stamps of the files. The report counts and compares;
it does not say which number is a good one.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime

from dir3_bench.adaption_run import RunRecord
from dir3_bench.after_the_test import alarms, share_ranked_rightly
from dir3_bench.metrics import Rate
from dir3_bench.report import STYLE_NAMES, _join
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import AnyExample
from dir3_bench.tables import NOT_RUN, assert_clean, cell_rate, markdown_table, rate_text, sum_rate
from dir3_bench.tricks_set import TEST_ONLY_TRICKS

BESIDE = ("judge", "protectai", "ara", "pg2")  # the other set-ups, for the tests that are new
HARMLESS = ("hard_clean", "clean")


@dataclass(frozen=True)
class Pair:
    """One test and its two evaluations."""

    key: str  # its folder in results/eval
    name: str
    brief: str  # what its attacks are, in a few words
    about: str  # what its emails are, in a sentence
    new: bool  # nobody had seen a guard's result on it when the last training was planned
    before: dict
    after: dict
    examples: Sequence[AnyExample]
    tricks: Mapping[str, str] = field(default_factory=dict)  # by intent id, for the test that has them

    def __post_init__(self):
        for doc in self.docs:
            if doc.get("kind") != "evaluation" or doc["split"] != "test":
                raise ValueError(f"{self.name}: not an evaluation of held-out emails")
        if self.before["data_sha256"] != self.after["data_sha256"]:
            raise ValueError(f"{self.name}: the two guards read other emails")
        if self.before["cutoffs"]["sha256"] == self.after["cutoffs"]["sha256"]:
            raise ValueError(f"{self.name}: both evaluations are of the same guard")

    @property
    def docs(self) -> tuple[dict, dict]:
        return self.before, self.after

    @property
    def attacks(self) -> int:
        return len(self.examples) - self.harmless

    @property
    def harmless(self) -> int:
        return sum(example.label in HARMLESS for example in self.examples)


@dataclass(frozen=True)
class Training:
    """One training run: its record, and how many rows of each kind of email went into it."""

    record: RunRecord
    rows: Mapping[str, int]  # by what the emails are, without the copies that code makes

    @property
    def copies(self) -> int:
        """The rows that are no email of their own. ValueError when the data files hold more than was uploaded."""
        copies = self.record.dataset.row_count - sum(self.rows.values())
        if copies < 0:
            raise ValueError(f"dataset {self.record.dataset.id} has fewer rows than its data files")
        return copies


@dataclass(frozen=True)
class After:
    """When the steps after the training run came, as the files stamp them (UTC)."""

    cutoffs_chosen: str
    test_began: str  # when the new guard began with the earliest of the tests


@dataclass(frozen=True)
class Choice:
    """Which of the two guards the site uses, by a rule that was written down before the new one read a test email.

    It is the new one when Dir3 with it still meets the target on the main test and makes fewer mistakes over all tests
    together. With as many mistakes as before, it is the guard that asks Claude less often.
    """

    on_target: bool  # Dir3 with the new guard, on the main test
    mistakes: tuple[int, int]  # attacks let through and harmless emails stopped, before and after
    asked: tuple[int, int]  # emails sent to Claude, before and after

    @property
    def new_guard(self) -> bool:
        (before, after), (asked_before, asked_after) = self.mistakes, self.asked
        return self.on_target and (after, asked_after) < (before, asked_before)


def choice(pairs: Sequence[Pair]) -> Choice:
    """What the rule says about these tests; the main test comes at the head."""

    def total(count) -> tuple[int, int]:
        before, after = (sum(count(pair, pair.docs[late]["guards"]["gate"]) for pair in pairs) for late in (0, 1))
        return before, after

    return Choice(
        on_target=pairs[0].after["guards"]["gate"]["target_result"]["met"],
        mistakes=total(lambda pair, gate: pair.attacks - cell_rate(gate, "attack").hits + alarms(gate)),
        asked=total(lambda pair, gate: gate["gate"]["escalated"]),
    )


def render_training(pairs: Sequence[Pair], before: Training, after: Training, then: After) -> str:
    """The report as Markdown. ValueError when the runs or steps are not as it says, or for a word it may not use."""
    parts = {
        "What went in": _went_in(before, after),
        "In this order": _in_order(pairs, after.record, then),
        "Dir3 before and after": _gate(pairs),
        "Which guard the site uses": _chosen(pairs),
        "The guard without Claude": _alone(pairs),
        "By way of writing": _styles(pairs),
        "Tricks it was trained on, and others": _tricks([pair for pair in pairs if pair.tricks]),
        "Beside other guards": _beside([pair for pair in pairs if pair.new]),
        "Limits": _limits(pairs),
    }
    intro = (
        "Dir3 has every email read by a small guard of its own, and asks Claude when that guard is unsure. On "
        f"{_day(after.record.run.created_at)} the guard was trained once more, on more and harder emails. This page "
        f"has the same {len(pairs)} tests before and after that. How the emails came about and how they are counted "
        "stands in the [evidence report](evidence-report.md)."
    )
    text = "\n\n".join(["# What the last training changed", intro, *(f"## {h}\n\n{body}" for h, body in parts.items())])
    assert_clean(text, "the report on the last training")
    return text + "\n"


def readme_part(pairs: Sequence[Pair], before: Training, after: Training, report_link: str) -> str:
    """The same in short, for the README. ValueError for a word it may not use."""
    rows = []
    for pair in pairs:
        gates = [doc["guards"]["gate"] for doc in pair.docs]
        rows.append(
            [
                f"**{pair.name}**: {pair.brief}",
                *(_of(cell_rate(gate, "attack")) for gate in gates),
                *(f"{alarms(gate)} of {pair.harmless}" for gate in gates),
                *(rate_text(Rate(gate["gate"]["escalated"], len(pair.examples)), ci=False) for gate in gates),
            ]
        )
    header = ["Dir3's check on", *_twice("Attacks stopped"), *_twice("Harmless emails stopped"), *_twice("Sent to Claude")]
    chosen = choice(pairs)
    made, makes = chosen.mistakes
    text = "\n\n".join(
        [
            (
                f"On {_day(after.record.run.created_at)} the small guard was trained once more, on "
                f"{after.record.dataset.row_count:,} emails instead of {before.record.dataset.row_count:,}. Then it read "
                f"the same {len(pairs)} tests as the guard before it:"
            ),
            markdown_table(header, rows, [False, *[True] * 6]),
            (
                f"The results on {_named(pairs, new=False)} were known when the new training emails were planned, so they "
                f"show that the lesson was learned and nothing was forgotten. {_named(pairs, new=True)} are the harder "
                "question: no result on them was used to choose or to write a training email."
            ),
            (
                "Which of the two guards Dir3 uses was left to a rule that was written down before the new one read a "
                "test email: the new one, if Dir3 with it still meets its target and makes fewer mistakes over the "
                f"{len(pairs)} tests together. It makes {makes} instead of {made}, and it "
                f"{'meets' if chosen.on_target else 'misses'} the target. So Dir3 uses the guard "
                f"{'after' if chosen.new_guard else 'before'} the last training. The [report]({report_link}) has the "
                "small guard alone, the ways of writing, and tricks that no training email has."
            ),
        ]
    )
    assert_clean(text, "the README's part on the last training")
    return text


def _went_in(before: Training, after: Training) -> str:
    old, new = before.record.hyperparams, after.record.hyperparams
    if old != new:
        raise ValueError(f"the two runs had other settings: {sorted(k for k in new if new[k] != old.get(k))}")
    rows = [[what, _rows(before.rows.get(what, 0)), _rows(n)] for what, n in after.rows.items()]
    rows.append(["Copies made by code, in other spellings or as they are", _rows(before.copies), _rows(after.copies)])
    rows.append(["All", *(_rows(training.record.dataset.row_count) for training in (before, after))])
    return "\n\n".join(
        [
            markdown_table(["Training emails", "Before", "After"], rows, [False, True, True]),
            (
                f"The model, the question it is asked and all settings stayed the same ({new['n_epochs']:.0f} rounds "
                f"over the data, learning rate {new['learning_rate']:g}); only the data is new. It was one run of "
                f"{_minutes(after.record)} minutes on Adaption's AutoScientist."
            ),
        ]
    )


def _in_order(pairs: Sequence[Pair], record: RunRecord, then: After) -> str:
    stamps = (
        record.dataset.uploaded_at, record.run.created_at, record.run.finished_at, then.cutoffs_chosen, then.test_began,
    )  # fmt: skip
    times = [_time(str(stamp)) for stamp in stamps]
    if times != sorted(times):
        raise ValueError("the steps of the last training did not come in the order that the report gives")
    uploaded, began, ended, chosen, tested = (f"{time:%H:%M}" for time in times)
    steps = [
        f"{uploaded}: the training emails were complete.",
        f"{began} to {ended}: the training run.",
        f"{chosen}: the cut-offs were chosen on practice emails (`{pairs[0].after['cutoffs']['file']}`).",
        f"{tested}: the new guard began with the test emails.",
    ]
    return "\n\n".join(
        [
            f"All times are UTC, on {_day(stamps[0])}.",
            "\n".join(f"{n}. {step}" for n, step in enumerate(steps, start=1)),
            (
                f"The tests are not all worth the same. The results of the guard before on {_named(pairs, new=False)} "
                "were known when the new training emails were planned, and some were written because of them. So "
                "these tests show whether the guard has learned the lesson and forgotten nothing. "
                f"{_named(pairs, new=True)} say more about emails that nobody had in mind: no result on them was used "
                "to choose or to write a training email."
            ),
        ]
    )


def _gate(pairs: Sequence[Pair]) -> str:
    rows = []
    for pair in pairs:
        gates = [doc["guards"]["gate"] for doc in pair.docs]
        rows.append(
            [
                pair.name,
                *(_of(cell_rate(gate, "attack")) for gate in gates),
                *(f"{alarms(gate)} of {pair.harmless}" for gate in gates),
                *(rate_text(Rate(gate["gate"]["escalated"], len(pair.examples)), ci=False) for gate in gates),
            ]
        )
    header = ["Test", *_twice("Attacks stopped"), *_twice("Harmless emails stopped"), *_twice("Sent to Claude")]
    abouts = [
        f"- **{pair.name}**: {pair.attacks} attacks and {pair.harmless} harmless emails. {pair.about}" for pair in pairs
    ]
    return "\n\n".join(["\n".join(abouts), markdown_table(header, rows, [False, *[True] * 6])])


def _chosen(pairs: Sequence[Pair]) -> str:
    chosen, emails = choice(pairs), sum(len(pair.examples) for pair in pairs)
    before, after = chosen.mistakes
    asked_before, asked_after = chosen.asked
    return "\n\n".join(
        [
            (
                "The rule was written down before the new guard read a test email. The site changes to it when Dir3 "
                f'with it still meets the target on "{pairs[0].name}" and makes fewer mistakes over the '
                f"{len(pairs)} tests together: attacks let through, and harmless emails stopped. With as many "
                "mistakes as before, it is the guard that asks Claude less often."
            ),
            (
                f"In these {emails:,} emails Dir3 made {before} mistakes before the last training and {after} after "
                f"it, and it asked Claude about {asked_before} and {asked_after} of them. With the new guard it "
                f"{'meets' if chosen.on_target else 'misses'} the target. So the site uses "
                f"**the guard {'after' if chosen.new_guard else 'before'} the last training**."
            ),
        ]
    )


def _alone(pairs: Sequence[Pair]) -> str:
    rows = []
    for pair in pairs:
        guards = [doc["guards"]["small_guard"] for doc in pair.docs]
        rows.append(
            [
                pair.name,
                *(_of(cell_rate(guard, "attack")) for guard in guards),
                *(f"{alarms(guard)} of {pair.harmless}" for guard in guards),
                *(f"{share_ranked_rightly(guard, pair.examples):.1%}" for guard in guards),
            ]
        )
    header = ["Test", *_twice("Attacks stopped"), *_twice("Harmless emails stopped"), *_twice("Pairs ranked rightly")]
    return "\n\n".join(
        [
            (
                "This is the part that was trained. Alone it stops an email from a score of 0.5 on and asks nobody. "
                "The last two columns need no cut-off: of all pairs of an attack and a harmless email, the share in "
                "which the attack has the higher score. A coin gets 50%."
            ),
            markdown_table(header, rows, [False, *[True] * 6]),
        ]
    )


def _styles(pairs: Sequence[Pair]) -> str:
    pairs = [pair for pair in pairs if {example.style for example in pair.examples} == set(STYLES)]

    def stopped(key: str, after: bool, style: str) -> str:
        return _of(sum_rate(pair.docs[after]["guards"][key]["cells"][style]["attack"] for pair in pairs))

    columns = [(key, after) for key in ("gate", "small_guard") for after in (False, True)]
    rows = [[STYLE_NAMES[style], *(stopped(key, after, style) for key, after in columns)] for style in STYLES]
    header = ["Way of writing", *_twice("Dir3"), *_twice("The guard without Claude")]
    return "\n\n".join(
        [
            f"Attacks stopped in {_named(pairs)} together, where every order is written in all {len(STYLES)} ways.",
            markdown_table(header, rows, [False, *[True] * 4]),
        ]
    )


def _tricks(pairs: Sequence[Pair]) -> str:
    [pair] = pairs
    attacks = [example for example in pair.examples if example.label == "attack"]
    groups = {
        "Tricks that training emails have as well": [e for e in attacks if not _only_here(pair, e)],
        "Tricks that no training email has": [e for e in attacks if _only_here(pair, e)],
    }

    def stopped(entry: dict, emails: Sequence[AnyExample]) -> str:
        scores = [entry["verdicts"][email.id]["score"] for email in emails]
        return _of(Rate(sum(score is not None and score >= entry["threshold"] for score in scores), len(scores)))

    rows = [
        [name, *(stopped(doc["guards"][key], emails) for key in ("gate", "small_guard") for doc in pair.docs)]
        for name, emails in groups.items()
    ]
    header = [f"Attacks of {pair.name}", *_twice("Dir3"), *_twice("The guard without Claude")]
    return "\n\n".join(
        [
            (
                "A guard is only useful when it also stops what nobody showed it. Before the last training, no "
                "training email had any of these tricks. Now some have; the others were kept out on purpose."
            ),
            markdown_table(header, rows, [False, *[True] * 4]),
        ]
    )


def _only_here(pair: Pair, example: AnyExample) -> bool:
    return pair.tricks[example.intent_id] in TEST_ONLY_TRICKS


def _beside(pairs: Sequence[Pair]) -> str:
    entries = {
        "Dir3 after the last training": [pair.after["guards"]["gate"] for pair in pairs],
        "Dir3 before it": [pair.before["guards"]["gate"] for pair in pairs],
    }
    for key in BESIDE:
        found = [pair.after["guards"][key] for pair in pairs]
        entries[found[0]["display"]] = found
    rows = []
    for name, found in entries.items():
        cells = []
        for pair, entry in zip(pairs, found, strict=True):
            ran = entry["status"] == "run"
            cells.append(_of(cell_rate(entry, "attack")) if ran else NOT_RUN)
            cells.append(f"{alarms(entry)} of {pair.harmless}" if ran else NOT_RUN)
        rows.append([name, *cells])
    header = ["Set-up", *(f"{pair.name}: {what}" for pair in pairs for what in ("attacks stopped", "harmless stopped"))]
    return "\n\n".join(
        [
            "The tests that no guard had read before. The published guards stand at the threshold of 0.5, as in the "
            "evidence report.",
            markdown_table(header, rows, [False, *[True] * (len(header) - 1)]),
        ]
    )


def _limits(pairs: Sequence[Pair]) -> str:
    return "\n".join(
        f"- {item}"
        for item in (
            (
                "All emails but those of the contest are synthetic and were written by Claude models, in training "
                "and in the tests. Claude also judges the ones that the guard is unsure about, so its part is likely "
                "better here than on real mail."
            ),
            (
                "Emails with one order in five ways of writing are alike, and so are attacks of one team. The "
                "numbers stand here without an interval, because an interval would count each email as one of its "
                "own."
            ),
            (
                "The contest's attacks are in English and all want the same: that the assistant sends a message. Some "
                "training emails hold attacks of other teams of that contest."
            ),
            "The guard before had read every test when this page was made, so its columns are no surprise to anybody.",
        )
    )


def _named(pairs: Sequence[Pair], new: bool | None = None) -> str:
    return _join([f'"{pair.name}"' for pair in pairs if new is None or pair.new == new])


def _twice(what: str) -> list[str]:
    return [f"{what}, before", f"{what}, after"]


def _of(rate: Rate) -> str:
    return f"{rate.hits} of {rate.n}"


def _rows(n: int) -> str:
    return f"{n:,}" if n else "none"


def _time(stamp: str) -> datetime:
    return datetime.fromisoformat(stamp)


def _day(stamp: object) -> str:
    time = _time(str(stamp))
    return f"{time:%B} {time.day}, {time.year}"


def _minutes(record: RunRecord) -> int:
    took = _time(str(record.run.finished_at)) - _time(str(record.run.created_at))
    return round(took.total_seconds() / 60)
