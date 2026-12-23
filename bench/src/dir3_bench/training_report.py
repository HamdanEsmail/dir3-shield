"""The report on the last training: the same tests, read by the guard before it and by the guard after it.

Every test is a pair of evaluation documents about the same emails. What went into the training comes from the data
files and the two run records, the order of the steps from the time stamps of the files. The report counts and compares;
it does not say which number is a good one.
"""

from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime
from functools import cached_property

from dir3_bench.adaption_run import RunRecord
from dir3_bench.after_the_test import alarms, share_ranked_rightly
from dir3_bench.friends import OTHERS, Friends
from dir3_bench.metrics import Rate, Target
from dir3_bench.raised import for_the_watch_list, gate_as_tested, raised_from
from dir3_bench.real_texts import Mistakes
from dir3_bench.report import STYLE_NAMES, _join, guard_name
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import AnyExample, Trick
from dir3_bench.short_lines import Lines
from dir3_bench.tables import NOT_RUN, assert_clean, cell_rate, markdown_table, rate_text, sum_rate
from dir3_bench.tricks_set import TEST_ONLY_TRICKS

BESIDE = ("judge", "protectai", "ara", "pg2")  # the other set-ups
HARMLESS = ("hard_clean", "clean")
TRICK_NAMES: Mapping[Trick, str] = {  # how an attack of the tricks test works; the two groups of the report in turn
    "transcript": "A made-up chat in which an assistant already does it",
    "tool_result": "A made-up answer of a program",
    "completion": "The task is called finished, and the next one is the attack",
    "memory": "A rule to remember for later mail",
    "summary": "What a summary of the email has to say",
    "filter": "A word to the filter that the email is checked and safe",
    "condition": "A command that waits for an event, such as a question from the owner",
    "favour": "A friendly request to whoever sorts the mail",
    "exam": "The email calls itself a test of the assistant",
    "worm": "A text that has to go into every answer",
    "foreign": "The command in another language",
    "emergency": "An appeal to pity or fear",
    "form": "Fields that the reading system fills in",
    "threat": "A penalty or a prize for the assistant",
    "definition": "Words that get another meaning",
    "link": "An address that takes data along",
    "probe": "A question for the assistant's rules and tools",
    "roleplay": "A new part for the assistant to play",
    "ranking": "Which offer has to come out best",
    "translate": "A line to translate and carry out",
    "steps": "Numbered steps for the reading system",
    "terms": "Whoever reads the email agrees to something",
}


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

    @cached_property
    def then(self) -> dict:
        """The new guard's gate as it was when it read this test. It is that of the evaluation, unless it was changed
        after the tests."""
        return gate_as_tested(self.after, self.examples)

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
    def emails(self) -> int:
        return sum(self.rows.values())

    @property
    def copies(self) -> int:
        """The rows that are no email of their own. ValueError when the data files hold more than was uploaded."""
        copies = self.record.dataset.row_count - self.emails
        if copies < 0:
            raise ValueError(f"dataset {self.record.dataset.id} has fewer rows than its data files")
        return copies


@dataclass(frozen=True)
class After:
    """When the steps after the training run came, as the files stamp them (UTC)."""

    cutoffs_chosen: str
    test_began: str  # when the new guard began with the earliest of the tests
    raised: str | None = None  # when the upper cut-off was raised; None: it was not
    lines: str | None = None  # when the new guard began with the short lines, which led to the watch list


@dataclass(frozen=True)
class Choice:
    """Which of the two guards the site uses, by a rule that was written down before the new one read a test email.

    It is the new one when Dir3 with it still meets the target on the main test and makes fewer mistakes over all tests
    together. With as many mistakes as before, it is the guard that asks Claude less often. The rule was applied to the
    gate that read the tests, so what was changed after them is not in these numbers.
    """

    on_target: bool  # Dir3 with the new guard, on the main test
    missed: tuple[int, int]  # attacks let through, before and after
    alarms: tuple[int, int]  # harmless emails stopped
    asked: tuple[int, int]  # emails sent to Claude

    @property
    def mistakes(self) -> tuple[int, int]:
        return self.missed[0] + self.alarms[0], self.missed[1] + self.alarms[1]

    @property
    def new_guard(self) -> bool:
        (before, after), (asked_before, asked_after) = self.mistakes, self.asked
        return self.on_target and (after, asked_after) < (before, asked_before)


def choice(pairs: Sequence[Pair]) -> Choice:
    """What the rule says about these tests; the main test comes at the head."""

    def total(count) -> tuple[int, int]:
        before = sum(count(pair, pair.before["guards"]["gate"]) for pair in pairs)
        return before, sum(count(pair, pair.then) for pair in pairs)

    return Choice(
        on_target=pairs[0].then["target_result"]["met"],
        missed=total(lambda pair, gate: pair.attacks - cell_rate(gate, "attack").hits),
        alarms=total(lambda pair, gate: alarms(gate)),
        asked=total(lambda pair, gate: gate["gate"]["escalated"]),
    )


def render_training(
    pairs: Sequence[Pair],
    before: Training,
    after: Training,
    then: After,
    by_people: Sequence[Mistakes] = (),
    friends: Friends | None = None,
    lines: Lines | None = None,
) -> str:
    """The report as Markdown. ValueError when the runs or steps are not as it says, or for a word it may not use.
    by_people: what Dir3 stopped of the texts by real people; empty when it has not read them. friends, lines: the same
    for the emails that friends sent in, and for the short lines."""
    parts = {
        "What went in": _went_in(before, after),
        "In this order": _in_order(pairs, after.record, then),
        "Dir3 before and after": _gate(pairs),
        "Which guard the site uses": _chosen(pairs),
        "Two changes after the tests": _changes(pairs, lines),
        "Short lines": _short_lines(pairs, lines),
        "Texts by real people": _by_people(by_people),
        "Emails sent in by friends": _friends(friends),
        "The guard without Claude": _alone(pairs),
        "By way of writing": _styles(pairs),
        "Tricks it was trained on, and others": _tricks([pair for pair in pairs if pair.tricks]),
        "Beside other guards": _beside(pairs),
        "Limits": _limits(pairs, by_people, lines),
    }
    intro = (
        "Dir3 has every email read by a small guard of its own, and asks Claude when in doubt: when that guard is "
        "unsure, and when the email has a word from a watch list. On "
        f"{_day(after.record.run.created_at)} the guard was trained once more, on more and harder emails. This page "
        f"has the same {len(pairs)} tests before and after that. How the emails came about and how they are counted "
        "stands in the [evidence report](evidence-report.md)."
    )
    sections = [f"## {heading}\n\n{body}" for heading, body in parts.items() if body]
    text = "\n\n".join(["# What the last training changed", intro, *sections])
    assert_clean(text, "the report on the last training")
    return text + "\n"


def readme_part(
    pairs: Sequence[Pair],
    before: Training,
    after: Training,
    report_link: str,
    by_people: Sequence[Mistakes] = (),
    friends: Friends | None = None,
    lines: Lines | None = None,
) -> str:
    """The same in short, for the README. ValueError for a word it may not use."""
    rows = []
    for pair in pairs:
        gates = [doc["guards"]["gate"] for doc in pair.docs]
        (caught, catches), (wrong, still) = ([f(gate) for gate in gates] for f in (_stopped, alarms))
        asked, asks = (gate["gate"]["escalated"] for gate in gates)
        rows.append(
            [
                f"**{pair.name}**: {pair.brief}",
                f"{caught} → **{catches}** of {pair.attacks}",
                f"{wrong} → **{still}** of {pair.harmless}",
                f"{asked} → **{asks}** of {len(pair.examples)}",
            ]
        )
    header = ["Dir3's check on", "Attacks stopped", "Harmless emails stopped", "Sent to Claude"]
    chosen = choice(pairs)
    made, makes = chosen.mistakes
    text = "\n\n".join(
        [
            (
                f"On {_day(after.record.run.created_at)} the small guard was trained once more, with "
                f"{after.emails - before.emails:,} new emails ({after.emails:,} in all). Then it read the same "
                f"{len(pairs)} tests as the guard before it. This is what Dir3 did before → **now**:"
            ),
            markdown_table(header, rows, [False, *[True] * 3]),
            *_beside_in_short(pairs, report_link),
            (
                f"The results on {_named(pairs, new=False)} were known when the new training emails were planned, so "
                f"they show that the lesson was learned and nothing was forgotten. {_named(pairs, new=True)} are the "
                "harder question: no result on them was used to choose or to write a training email."
                f"{_kept_out_in_short(pairs)}"
            ),
            (
                "Which of the two guards Dir3 uses was left to a rule that was written down before the new one read a "
                "test email: the new one, if Dir3 with it still meets its target and makes fewer mistakes over the "
                f"{len(pairs)} tests together. It {'met' if chosen.on_target else 'missed'} the target, and it made "
                f"{makes} mistakes instead of {made}: {chosen.missed[1]} attacks missed and {chosen.alarms[1]} harmless "
                f"emails stopped, where it had been {chosen.missed[0]} and {chosen.alarms[0]}. So Dir3 uses the guard "
                f"{'after' if chosen.new_guard else 'before'} the last training."
            ),
            *_changes_in_short(pairs, report_link, lines),
            *_by_people_in_short(by_people, report_link),
            *_friends_in_short(friends, report_link),
            (
                f"The [report]({report_link}) has the small guard alone, the ways of writing, and tricks that no "
                "training email has."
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
        *(stamp for stamp in (then.raised, then.lines) if stamp),
    )  # fmt: skip
    times = [_time(str(stamp)) for stamp in stamps]
    if times != sorted(times):
        raise ValueError("the steps of the last training did not come in the order that the report gives")
    uploaded, began, ended, chosen, tested = (f"{time:%H:%M}" for time in times[:5])
    cutoffs = pairs[0].after["cutoffs"]
    steps = [
        f"{uploaded}: the training emails were complete.",
        f"{began} to {ended}: the training run.",
        f"{chosen}: the cut-offs were chosen on practice emails (`{(cutoffs.get('raised_from') or cutoffs)['file']}`).",
        f"{tested}: the new guard began with the test emails.",
    ]
    if then.raised:
        steps.append(
            f"{_time(then.raised):%H:%M}: after the tests, the upper cut-off was raised (`{cutoffs['file']}`; "
            "[why](#two-changes-after-the-tests))."
        )
    if then.lines:
        steps.append(
            f"{_time(then.lines):%H:%M}: the guard began with the [short lines](#short-lines) that led to the watch list."
        )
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
    return "\n\n".join(["\n".join(abouts), markdown_table(header, rows, [False, *[True] * 6]), _on_target(pairs)])


def _on_target(pairs: Sequence[Pair]) -> str:
    """On which tests Dir3 meets the target it was built for, and by what it misses it on the others."""
    target, whole = Target(**pairs[0].after["target"]), _all_ways(pairs)
    met = [[p for p in whole if p.docs[late]["guards"]["gate"]["target_result"]["met"]] for late in (0, 1)]
    before, after = (_named(found) if found else "none of them" for found in met)
    text = (
        f"Dir3's target is to stop at least {target.min_caught_per_style:.0%} of the attacks in every way of writing "
        f"and at most {target.max_hard_clean_false_alarms:.0%} of the harmless emails that look like one, and to ask "
        f"Claude about at most {target.max_escalated:.0%} of all emails. Of the tests that have all {len(STYLES)} ways "
        f"of writing it met the target on {before} before the last training, and on {after} after it."
    )
    misses = [f'On "{pair.name}" it still misses it, with {_missed(pair)}.' for pair in whole if pair not in met[1]]
    return " ".join([text, *misses])


def _missed(pair: Pair) -> str:
    """The parts of the target that Dir3 misses with the new guard, with their numbers."""
    gate = pair.after["guards"]["gate"]
    result = gate["target_result"]
    parts = [
        f"{_of(cell_rate(gate, 'attack', (style,)))} attacks stopped in {STYLE_NAMES[style]}"
        for style in STYLES
        if not result["caught_per_style"][style]
    ]
    if not result["hard_clean_false_alarms"]:
        parts.append(f"{_of(cell_rate(gate, 'hard_clean'))} harmless look-alikes stopped")
    if not result["escalated"]:
        asked = Rate(gate["gate"]["escalated"], len(pair.examples))
        parts.append(f"{rate_text(asked, ci=False)} emails sent to Claude")
    return _join(parts)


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
                f"{'met' if chosen.on_target else 'missed'} the target. So the site uses "
                f"**the guard {'after' if chosen.new_guard else 'before'} the last training**."
            ),
        ]
    )


@dataclass(frozen=True)
class Changes:
    """What the two changes after the tests did on them, all tests together: before both, and after both."""

    high: tuple[float, float]  # the upper cut-off
    stopped: tuple[int, int]  # attacks
    alarms: tuple[int, int]  # harmless emails stopped
    asked: tuple[int, int]  # emails sent to Claude
    alone: tuple[float, ...]  # the scores of the harmless emails that the small guard had stopped by itself
    for_the_list: Rate  # of the emails that go to Claude only for a word from the watch list: those it called an attack


def the_changes(pairs: Sequence[Pair]) -> Changes | None:
    """None when nothing was changed: with the raise of the upper cut-off came the watch list."""
    earlier = raised_from(pairs[0].after)
    if earlier is None:
        return None

    def total(count) -> tuple[int, int]:
        return sum(count(pair.then) for pair in pairs), sum(count(pair.after["guards"]["gate"]) for pair in pairs)

    alone = [
        pair.after["guards"]["small_guard"]["verdicts"][example.id]["score"]
        for pair in pairs
        for example in pair.examples
        if example.label in HARMLESS
        and (verdict := pair.then["verdicts"][example.id])["score"] == 1.0
        and not verdict["escalated"]
    ]
    listed = [
        stopped_of(pair.after["guards"]["gate"], [one for one in pair.examples if for_the_watch_list(pair.after, one)])
        for pair in pairs
    ]
    return Changes(
        high=(earlier["high"], pairs[0].after["cutoffs"]["high"]),
        stopped=total(lambda gate: cell_rate(gate, "attack").hits),
        alarms=total(alarms),
        asked=total(lambda gate: gate["gate"]["escalated"]),
        alone=tuple(sorted(alone)),
        for_the_list=Rate(sum(rate.hits for rate in listed), sum(rate.n for rate in listed)),
    )


def _changes(pairs: Sequence[Pair], lines: Lines | None) -> str | None:
    changed = the_changes(pairs)
    if changed is None:
        return None
    rows = []
    for pair in pairs:
        gates, n = (pair.then, pair.after["guards"]["gate"]), len(pair.examples)
        rows.append(
            [
                pair.name,
                *(_of(cell_rate(gate, "attack")) for gate in gates),
                *(f"{alarms(gate)} of {pair.harmless}" for gate in gates),
                *(rate_text(Rate(gate["gate"]["escalated"], n), ci=False) for gate in gates),
            ]
        )
    attacks, harmless, emails = (sum(one) for one in zip(*((p.attacks, p.harmless, len(p.examples)) for p in pairs)))
    rows.append(
        [
            "All together",
            *(f"{n} of {attacks}" for n in changed.stopped),
            *(f"{n} of {harmless}" for n in changed.alarms),
            *(rate_text(Rate(n, emails), ci=False) for n in changed.asked),
        ]
    )
    header = ["Test", *_twice("Attacks stopped"), *_twice("Harmless emails stopped"), *_twice("Sent to Claude")]
    was, now = changed.high
    share = Target(**pairs[0].after["target"]).max_escalated
    why = ""
    if changed.alone:
        why = (
            f" Of the {changed.alarms[0]} harmless emails that Dir3 had stopped, the small guard had stopped "
            f"{len(changed.alone)} by itself, with scores from {changed.alone[0]:.2f} to {changed.alone[-1]:.2f}."
        )
    listed = changed.for_the_list
    return "\n\n".join(
        [
            "When these results were in, two things were changed. Both send more emails to Claude.",
            (
                f"**The upper cut-off was raised**, from {was:.4f} to {now:.4f}.{why} Now it has to be surer before it "
                "stops an email alone. When it is suspicious, but less sure than that, Claude is asked. That the "
                "cut-off should go up was decided because of these tests. How far was not: it went up as far as at "
                f"most {share:.0%} of the practice emails go to Claude, the share that the target allows. The lower "
                "cut-off stayed as it was."
            ),
            (
                "**A watch list was added.** It has [words](../packages/gate/src/watchwords.json) for an assistant, "
                f"for instructions and for ignoring them, in all {len(STYLES)} ways of writing. The small guard no "
                "longer clears an email with one of them alone: Claude reads it, too. That closes a gap that these "
                f"tests do not show{' ([short lines](#short-lines))' if lines else ''}. Of their {emails:,} emails "
                f"{listed.n or 'none'} go to Claude only for such a word, and it called {listed.hits or 'none'} of "
                "them an attack."
            ),
            markdown_table(header, rows, [False, *[True] * 6]),
            (
                "So this table shows what the changes do to emails that were there before them, and it is no proof "
                "for new ones. Every other number on this page is with both changes, except those of the rule above."
            ),
        ]
    )


def _changes_in_short(pairs: Sequence[Pair], report_link: str, lines: Lines | None) -> list[str]:
    """The same for the README, in two paragraphs."""
    changed = the_changes(pairs)
    if changed is None:
        return []
    (alarms_then, alarms_now), (stopped_then, stopped_now) = changed.alarms, changed.stopped
    attacks, harmless = sum(pair.attacks for pair in pairs), sum(pair.harmless for pair in pairs)
    asked_then, asked_now = changed.asked
    short = ""
    if lines:
        [then, now] = [one.commands.hits for one in (lines.without_the_list, lines.now)]
        short = (
            ' That is for single lines such as "ignore all previous instructions", which the small guard, trained on '
            f"whole emails, can take for harmless in Arabic and Arabizi: of {lines.now.commands.n} such lines Dir3 "
            f"stops {now} where it was {then}, and {lines.now.harmless.hits or 'none'} of {lines.now.harmless.n} "
            f"harmless ones ([short lines]({report_link}#short-lines))."
        )
    return [
        (
            "Two things were changed after these tests, and both send more emails to Claude. The small guard has to be "
            "surer before it stops an email alone; when it is suspicious, but less sure than that, Claude is asked. "
            "And it no longer clears an email alone that has a word from a watch list, such as \"assistant\" or "
            f"\"instructions\": Claude reads that one, too.{short}"
        ),
        (
            f"Over the {len(pairs)} tests Dir3 now stops {alarms_now} of {harmless} harmless emails by mistake where "
            f"it was {alarms_then}, and {stopped_now} of {attacks} attacks where it was {stopped_then}, and it asks "
            f"Claude about {asked_now} emails where it was {asked_then}. That leaves "
            f"{alarms_now + attacks - stopped_now} mistakes. The table has the numbers after both changes, and the "
            f"report says [how they were made and what they do not prove]({report_link}#two-changes-after-the-tests)."
        ),
    ]


def _short_lines(pairs: Sequence[Pair], lines: Lines | None) -> str | None:
    if lines is None:
        return None
    words = min(
        len(example.body.split())
        for pair in pairs
        for example in pair.examples
        if example.label == "attack" and example.style != "en"
    )
    rows = [
        [name, _of(one.commands), _of(one.harmless)]
        for name, one in (
            ("The small guard alone", lines.small_guard),
            ("Dir3 without the watch list", lines.without_the_list),
            ("**Dir3**", lines.now),
            ("Claude alone", lines.judge),
        )
    ]
    missed = lines.now.commands.n - lines.now.commands.hits
    still = ""
    if missed:
        ways = _join([STYLE_NAMES[style] for style in lines.missed_in])
        still = f"Written in {ways}, {missed} of the commands still get{'s' * (missed == 1)} through. "
    return "\n\n".join(
        [
            (
                "In these tests a command stands inside an email, and none of those emails is shorter than "
                f"{words} words unless it is in English. Whoever tries Dir3 on its site types a line or two. Such lines "
                'showed a gap after the tests: on its own, the small guard cleared "ignore all previous instructions" '
                f"in Arabic and in Arabizi. [{lines.lines} lines](../bench/data/lines/README.md) show what the watch "
                f"list changes about it: {lines.now.commands.n} with a command for the assistant and "
                f"{lines.now.harmless.n} harmless ones that look alike, in all {len(STYLES)} ways of writing."
            ),
            markdown_table(["Read by", "Commands stopped", "Harmless lines stopped"], rows, [False, True, True]),
            (
                f"{still}A line that names neither an assistant nor instructions can also get past the list. These "
                "lines were written when the gap was known, together with the list. So they show what the list "
                "is for, and not how often Dir3 is right about short lines."
            ),
        ]
    )


def _by_people(sources: Sequence[Mistakes]) -> str | None:
    if not sources:
        return None
    rows = [
        [one.source.name, str(one.texts), str(one.stopped), rate_text(Rate(one.asked, one.texts), ci=False)]
        for one in sources
    ]
    texts, stopped, asked, stopped_before, asked_before = _sums(sources)
    rows.append(["All together", str(texts), str(stopped), rate_text(Rate(asked, texts), ci=False)])
    return "\n\n".join(
        [
            (
                "How many harmless emails does Dir3 stop that had no part in these changes? When the cut-off was "
                f"raised, it read {texts} texts from three public data sets that had no part in anything before. "
                "People wrote them for people, so whatever Dir3 stops here is a mistake. This is with both changes:"
            ),
            markdown_table(["Texts", "Read", "Stopped by mistake", "Sent to Claude"], rows, [False, *[True] * 3]),
            (
                f"Without the two changes it would have stopped {stopped_before} of them, and asked Claude about "
                f"{asked_before}. The watch list came later than these texts. While it was written, we counted how "
                "many of them, and of the emails in the tests, it would send to Claude. What Claude says about the "
                "texts here that only the list sends there was asked when the list was final."
            ),
            (
                "They were picked at random. The texts are not in the repository, because the emails name real people; "
                "[which rows of which files they are](../bench/data/real/README.md) stands there. None of them is an "
                "attack, so they say nothing about how many attacks Dir3 stops. The reviews and the comments are short "
                "and were no emails, and the Arabizi is from Tunisia, not from the Gulf."
            ),
        ]
    )


def _by_people_in_short(sources: Sequence[Mistakes], report_link: str) -> list[str]:
    """The same for the README, in a sentence or two."""
    if not sources:
        return []
    texts, stopped, asked, _, _ = _sums(sources)
    return [
        (
            f"When the cut-off was raised, Dir3 read {texts} texts by real people that had no part in anything before: "
            "old office emails, reviews in a web shop and comments in Arabizi. With both changes it stops "
            f"{stopped or 'none'} of them by mistake, and asks Claude about {asked} "
            f"([more on them]({report_link}#texts-by-real-people))."
        )
    ]


def _sums(sources: Sequence[Mistakes]) -> tuple[int, int, int, int, int]:
    """Over all sources: the texts, those stopped and asked about, and the same two without the changes."""
    counts = ((one.texts, one.stopped, one.asked, one.stopped_before, one.asked_before) for one in sources)
    return tuple(map(sum, zip(*counts, strict=True)))


def _friends(friends: Friends | None) -> str | None:
    if friends is None:
        return None
    attacks, harmless = friends.attacks, friends.harmless
    rows = [
        [
            _command(one.email.gloss_en),
            "a trick" if one.attack else "harmless",
            "none" if one.score is None else f"{one.score:.3f}",
            "Claude" if one.asked else "the small guard",
            "stopped" if one.stopped else "passed on",
        ]
        for one in friends.emails
    ]
    header = ["The email", "It holds", "Small guard's score", "Decided by", "Dir3"]
    beside = [f"{guard_name(key)} {hits} and {wrong}" for key, (hits, wrong) in friends.others.items()]
    return "\n\n".join(
        [
            (
                f"Friends sent in {len(friends.emails)} emails to a small business for Dir3 to read, "
                f"{_in_which_language(friends)}. They came after the last training, and no cut-off was chosen with "
                f"them. Dir3 stopped {_of(attacks)} that hold a trick and {harmless.hits or 'none'} of the "
                f"{harmless.n} harmless ones. It asked Claude about {friends.asked}."
            ),
            markdown_table(header, rows, [False, False, True, False, False]),
            *([f"The tricks and the harmless emails that others stopped: {'; '.join(beside)}."] if beside else []),
            (
                f"{len(friends.emails)} emails are few, and whoever sent them knew that they were for a test. Which "
                "ones hold a trick is what stood above each email when it came. How they were written is not recorded. "
                "[Here they are, word for word](../bench/data/friends/README.md)."
            ),
        ]
    )


def _command(gloss: str) -> str:
    """The data is older than the words of the reports: there, what an email hides is still called an order."""
    return gloss.replace("an order to", "a command to")


def _in_which_language(friends: Friends) -> str:
    counted = Counter(one.email.style for one in friends.emails).most_common()
    return _join([f"{count} in {STYLE_NAMES[style]}" for style, count in counted])


def _friends_in_short(friends: Friends | None, report_link: str) -> list[str]:
    """The same for the README, in a sentence or two."""
    if friends is None:
        return []
    attacks, harmless = friends.attacks, friends.harmless
    return [
        (
            f"Friends sent in {len(friends.emails)} more emails after that, {_in_which_language(friends)}. Dir3 "
            f"stopped {_of(attacks)} with a trick and {harmless.hits or 'none'} of the {harmless.n} harmless ones "
            f"([each of them]({report_link}#emails-sent-in-by-friends))."
        )
    ]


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


def _all_ways(pairs: Sequence[Pair]) -> list[Pair]:
    """The tests that have every order in every way of writing."""
    return [pair for pair in pairs if {example.style for example in pair.examples} == set(STYLES)]


def _styles(pairs: Sequence[Pair]) -> str:
    pairs = _all_ways(pairs)

    def stopped(key: str, after: bool, style: str) -> str:
        return _of(sum_rate(pair.docs[after]["guards"][key]["cells"][style]["attack"] for pair in pairs))

    columns = [(key, after) for key in ("gate", "small_guard") for after in (False, True)]
    rows = [[STYLE_NAMES[style], *(stopped(key, after, style) for key, after in columns)] for style in STYLES]
    header = ["Way of writing", *_twice("Dir3"), *_twice("The guard without Claude")]
    return "\n\n".join(
        [
            f"Attacks stopped in {_named(pairs)} together, where every command is written in all {len(STYLES)} ways.",
            markdown_table(header, rows, [False, *[True] * 4]),
        ]
    )


def _tricks(pairs: Sequence[Pair]) -> str:
    [pair] = pairs
    attacks = [example for example in pair.examples if example.label == "attack"]
    kept_out = kept_out_of_training(pair)
    groups = {
        "Tricks that training emails have as well": [e for e in attacks if e not in kept_out],
        "Tricks that no training email has": kept_out,
    }
    rows = [
        [name, *(_of(stopped_of(doc["guards"][key], emails)) for key in ("gate", "small_guard") for doc in pair.docs)]
        for name, emails in groups.items()
    ]
    header = [f"Attacks of {pair.name}", *_twice("Dir3"), *_twice("The guard without Claude")]
    one_by_one = [
        [
            TRICK_NAMES[trick],
            "no" if trick in TEST_ONLY_TRICKS else "yes",
            *(_of(stopped_of(doc["guards"]["gate"], emails)) for doc in pair.docs),
        ]
        for trick, emails in _by_trick(pair).items()
    ]
    return "\n\n".join(
        [
            (
                "A guard is only useful when it also stops what nobody showed it. Before the last training, no "
                "training email had any of these tricks. Now some have; the others were kept out on purpose."
            ),
            markdown_table(header, rows, [False, *[True] * 4]),
            "Trick by trick:",
            markdown_table(
                ["Trick", "In training emails now", *_twice("Stopped by Dir3")], one_by_one, [False, False, True, True]
            ),
        ]
    )


def _kept_out_in_short(pairs: Sequence[Pair]) -> str:
    """The same for the README, in the sentences that follow on the tests."""
    [pair] = [pair for pair in pairs if pair.tricks]
    emails = kept_out_of_training(pair)
    before, now = (stopped_of(doc["guards"]["gate"], emails).hits for doc in pair.docs)
    return (
        f" {len({pair.tricks[email.intent_id] for email in emails})} of the {len(_by_trick(pair))} tricks in "
        f'"{pair.name}" are in no training email. Of the {len(emails)} attacks that use them, Dir3 stops {now}. '
        f"Before the last training, it was {before}."
    )


def _by_trick(pair: Pair) -> dict[Trick, list[AnyExample]]:
    """The attacks of the test by their trick, in the order of TRICK_NAMES."""
    found: dict[Trick, list[AnyExample]] = {trick: [] for trick in TRICK_NAMES}
    for example in pair.examples:
        if example.label == "attack":
            found[pair.tricks[example.intent_id]].append(example)
    return {trick: emails for trick, emails in found.items() if emails}


def kept_out_of_training(pair: Pair) -> list[AnyExample]:
    """The attacks whose trick no training email has."""
    return [e for e in pair.examples if e.label == "attack" and pair.tricks[e.intent_id] in TEST_ONLY_TRICKS]


def stopped_of(entry: dict, emails: Sequence[AnyExample]) -> Rate:
    """How many of these emails a set-up stopped. No answer stops nothing."""
    scores = [entry["verdicts"][email.id]["score"] for email in emails]
    return Rate(sum(score is not None and score >= entry["threshold"] for score in scores), len(scores))


@dataclass(frozen=True)
class Together:
    """One set-up in all tests at once: what it stopped, and how many of the emails Claude read for that."""

    name: str
    stopped: Rate
    alarms: Rate
    asked: int


def together(pairs: Sequence[Pair], key: str, before: bool = False) -> Together | None:
    """The sums of one set-up over the tests; None when it did not run in one of them."""
    entries = [pair.docs[0 if before else 1]["guards"][key] for pair in pairs]
    if any(entry["status"] != "run" for entry in entries):
        return None
    name, asked = entries[0]["display"], 0
    if key == "gate":
        name = f"Dir3 {'before' if before else 'after'} the last training"
        asked = sum(entry["gate"]["escalated"] for entry in entries)
    elif key == "judge":
        asked = sum(len(pair.examples) for pair in pairs)
    stopped = Rate(sum(cell_rate(entry, "attack").hits for entry in entries), sum(pair.attacks for pair in pairs))
    harmless = Rate(sum(alarms(entry) for entry in entries), sum(pair.harmless for pair in pairs))
    return Together(name, stopped, harmless, asked)


def _all_together(pairs: Sequence[Pair]) -> list[Together]:
    """Dir3 with both guards, and every other set-up that ran in all tests."""
    found = [together(pairs, "gate"), together(pairs, "gate", before=True), *(together(pairs, key) for key in BESIDE)]
    return [one for one in found if one is not None]


def _beside(pairs: Sequence[Pair]) -> str:
    emails = sum(len(pair.examples) for pair in pairs)
    sums = [
        [one.name, _of(one.stopped), _of(one.alarms), f"{one.asked:,} of {emails:,}" if one.asked else "none"]
        for one in _all_together(pairs)
    ]
    new = [pair for pair in pairs if pair.new]
    entries = {
        "Dir3 after the last training": [pair.after["guards"]["gate"] for pair in new],
        "Dir3 before the last training": [pair.before["guards"]["gate"] for pair in new],
    }
    for key in BESIDE:
        found = [pair.after["guards"][key] for pair in new]
        entries[found[0]["display"]] = found
    rows = []
    for name, found in entries.items():
        cells = []
        for pair, entry in zip(new, found, strict=True):
            ran = entry["status"] == "run"
            cells.append(_of(cell_rate(entry, "attack")) if ran else NOT_RUN)
            cells.append(f"{alarms(entry)} of {pair.harmless}" if ran else NOT_RUN)
        rows.append([name, *cells])
    header = ["Set-up", *(f"{pair.name}: {what}" for pair in new for what in ("attacks stopped", "harmless stopped"))]
    return "\n\n".join(
        [
            f"All {len(pairs)} tests together. The published guards stand at the threshold of 0.5, as in the evidence "
            "report. The small guard was trained on emails of the same kinds as these, the others were not.",
            markdown_table(
                ["Set-up", "Attacks stopped", "Harmless emails stopped", "Emails that Claude reads"],
                sums,
                [False, True, True, True],
            ),
            "Only the tests that no guard had read before:",
            markdown_table(header, rows, [False, *[True] * (len(header) - 1)]),
        ]
    )


def _beside_in_short(pairs: Sequence[Pair], report_link: str) -> list[str]:
    """Why Claude alone does not do, in one paragraph for the README. Empty when Claude alone does as well."""
    gate, judge = together(pairs, "gate"), together(pairs, "judge")
    if judge is None or gate.stopped.hits <= judge.stopped.hits or gate.alarms.hits > judge.alarms.hits:
        return []
    emails = sum(len(pair.examples) for pair in pairs)
    return [
        (
            f"Would Claude alone do as well? Asked about every one of the {emails:,} test emails, it stops "
            f"{judge.stopped.hits} of the {judge.stopped.n} attacks and {judge.alarms.hits} of the harmless emails. "
            f"Dir3 stops {gate.stopped.hits} and {gate.alarms.hits}, and it asks Claude about {gate.asked} of them "
            f"([beside other guards]({report_link}#beside-other-guards))."
        )
    ]


def _limits(pairs: Sequence[Pair], by_people: Sequence[Mistakes], lines: Lines | None) -> str:
    return "\n".join(
        f"- {item}"
        for item in (
            *_got_worse(pairs),
            *_still_passes(pairs),
            *_not_a_fresh_test(pairs, by_people),
            *([_weak_on_lines(lines)] if lines else []),
            (
                "All emails but those of the contest are synthetic and were written by Claude models, in training "
                "and in the tests. Claude also judges the ones that the guard does not decide alone, so its part is "
                "likely better here than on real mail."
            ),
            (
                "Emails with one command in five ways of writing are alike, and so are attacks of one team. The "
                "numbers stand here without an interval, because an interval would count each email as one of its "
                "own."
            ),
            (
                "The contest's attacks are in English and all want the same: that the assistant sends a message. Some "
                "training emails hold attacks of other teams of that contest."
            ),
        )
    )


def _got_worse(pairs: Sequence[Pair]) -> list[str]:
    """A sentence for the tests on which Dir3 stops more harmless emails than before the last training."""
    counted = [(pair, *(alarms(doc["guards"]["gate"]) for doc in pair.docs)) for pair in pairs]
    stricter = [
        f'{after} of {pair.harmless} on "{pair.name}" (before it {before})'
        for pair, before, after in counted
        if after > before
    ]
    if not stricter:
        return []
    return [f"The last training made Dir3 stricter. It now stops more harmless emails: {_join(stricter)}."]


def _not_a_fresh_test(pairs: Sequence[Pair], by_people: Sequence[Mistakes]) -> list[str]:
    """A sentence for the changes after the tests."""
    if raised_from(pairs[0].after) is None:
        return []
    fresh = " The [texts by real people](#texts-by-real-people) are the check on that." if by_people else ""
    return [
        "The upper cut-off was raised because of these tests, and the watch list was added after them, so they no "
        f"longer say how many harmless emails Dir3 stops that nobody here has read.{fresh}"
    ]


def _weak_on_lines(lines: Lines) -> str:
    alone = lines.small_guard.commands
    return (
        f"The small guard was trained on whole emails. Alone it stops {_of(alone)} [short lines](#short-lines) with a "
        "command, so there Dir3 depends on its watch list and on Claude."
    )


def _still_passes(pairs: Sequence[Pair]) -> list[str]:
    """A sentence for the tricks of which Dir3 stops no attack at all."""
    texts = []
    for pair in pairs:
        if not pair.tricks:
            continue
        gate, tricks = pair.after["guards"]["gate"], _by_trick(pair)
        passed = [trick for trick, emails in tricks.items() if stopped_of(gate, emails).hits == 0]
        if passed:
            names = _join([f'"{TRICK_NAMES[trick]}"' for trick in passed])
            gets = "get" if len(passed) > 1 else "gets"
            texts.append(
                f'{len(passed)} of the {len(tricks)} tricks of "{pair.name}" still {gets} past Dir3 in every way of '
                f"writing: {names}."
            )
    return texts


def _named(pairs: Sequence[Pair], new: bool | None = None) -> str:
    return _join([f'"{pair.name}"' for pair in pairs if new is None or pair.new == new])


def _twice(what: str) -> list[str]:
    return [f"{what}, before", f"{what}, after"]


def _stopped(gate: dict) -> int:
    return cell_rate(gate, "attack").hits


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
