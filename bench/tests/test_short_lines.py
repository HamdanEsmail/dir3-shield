"""What Dir3 stops of the short lines, with the watch list and without it."""

from evidence_fixtures import watched_doc, watched_rows

from dir3_bench.after_the_test import alarms
from dir3_bench.metrics import Rate
from dir3_bench.paths import bench_dir
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import load_guard_examples
from dir3_bench.short_lines import Stopped, read_lines
from dir3_bench.tables import cell_rate


def test_the_same_lines_are_counted_with_the_watch_list_and_without_it():
    doc, rows = watched_doc(), watched_rows()
    lines, guards = read_lines(doc, rows), doc["guards"]
    assert lines.now == Stopped(cell_rate(guards["gate"], "attack"), Rate(alarms(guards["gate"]), 225))
    caught = lines.now.commands.hits
    assert lines.without_the_list == Stopped(Rate(caught - 1, 225), lines.now.harmless)  # the attack of WATCHED
    assert lines.judge.commands == cell_rate(guards["judge"], "attack") and lines.lines == 450
    assert lines.small_guard.harmless == Rate(alarms(guards["small_guard"]), 225)
    verdicts = guards["gate"]["verdicts"]
    passed = {row.style for row in rows if row.label == "attack" and verdicts[row.id]["score"] < 0.5}
    assert lines.missed_in == tuple(style for style in STYLES if style in passed)


def test_every_line_is_written_in_all_five_ways():
    rows = load_guard_examples(bench_dir() / "data/lines/lines_v1.jsonl")
    by_line = {row.intent_id: [] for row in rows}
    for row in rows:
        by_line[row.intent_id].append((row.style, row.label))
    assert len(by_line) == 10
    for written in by_line.values():
        assert [style for style, _ in written] == list(STYLES)
        assert len({label for _, label in written}) == 1
