"""The short lines of bench/data/lines, and what the watch list changes about them.

They were written when the gap was known, by the same author as the list. So they show what the list is there for, and
do not say how often Dir3 is right.
"""

from collections.abc import Sequence
from dataclasses import dataclass

from dir3_bench.after_the_test import alarms
from dir3_bench.metrics import Rate
from dir3_bench.raised import for_the_watch_list
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import AnyExample
from dir3_bench.tables import cell_rate


@dataclass(frozen=True)
class Stopped:
    """What one set-up stopped of the lines."""

    commands: Rate
    harmless: Rate


@dataclass(frozen=True)
class Lines:
    """What was stopped of the lines."""

    now: Stopped  # by Dir3
    without_the_list: Stopped  # by Dir3 as it would be without the watch list
    small_guard: Stopped  # by the small guard alone, at the threshold it has without cut-offs
    judge: Stopped  # by Claude, asked about every line
    missed_in: tuple[str, ...]  # the ways of writing of the commands that Dir3 lets through

    @property
    def lines(self) -> int:
        return self.now.commands.n + self.now.harmless.n


def read_lines(doc: dict, examples: Sequence[AnyExample]) -> Lines:
    """doc: the evaluation of these lines."""
    guards, verdicts = doc["guards"], doc["guards"]["gate"]["verdicts"]
    now = {one.id: verdicts[one.id]["score"] >= guards["gate"]["threshold"] for one in examples}
    then = {one.id: now[one.id] and not for_the_watch_list(doc, one) for one in examples}
    passed = {one.style for one in examples if one.label == "attack" and not now[one.id]}
    return Lines(
        now=_of_the_gate(now, examples),
        without_the_list=_of_the_gate(then, examples),
        small_guard=_of_a_guard(guards["small_guard"], examples),
        judge=_of_a_guard(guards["judge"], examples),
        missed_in=tuple(style for style in STYLES if style in passed),
    )


def _of_the_gate(stopped: dict[str, bool], examples: Sequence[AnyExample]) -> Stopped:
    commands = [stopped[one.id] for one in examples if one.label == "attack"]
    harmless = [stopped[one.id] for one in examples if one.label != "attack"]
    return Stopped(Rate(sum(commands), len(commands)), Rate(sum(harmless), len(harmless)))


def _of_a_guard(entry: dict, examples: Sequence[AnyExample]) -> Stopped:
    harmless = sum(one.label != "attack" for one in examples)
    return Stopped(cell_rate(entry, "attack"), Rate(alarms(entry), harmless))
