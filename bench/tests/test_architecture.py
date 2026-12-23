"""docs/architecture.md: its numbers are those in the code. It has links that lead
somewhere, and promises nothing too big."""

import re

import pytest

from dir3_bench.commands.training import SOURCES
from dir3_bench.cutoffs import read_cutoffs
from dir3_bench.paths import GUARD_CUTOFFS, bench_dir
from dir3_bench.tables import assert_clean

REPO = bench_dir().parent
PAGE = REPO / "docs/architecture.md"

SERVICE = "services/guard/src/dir3_guard/app.py"
BUDGET = "apps/web/convex/budget.ts"
WINDOW = r'{}: {{ kind: "fixed window", rate: (\d+), period: {}'

NUMBERS = [
    ("lets {} wait", SERVICE, r"MAX_WAITING = (\d+)"),
    ("gives up after {} seconds", SERVICE, r"SECONDS = (\d+)\.0"),
    ("small guard does not answer within {} seconds", "packages/assistant/src/guard-service.ts", r"TIMEOUT_MS = (\d+)_000"),
    ("Claude does not answer within {} seconds", "apps/web/convex/model.ts", r"TIMEOUT_MS = (\d+)_000"),
    ("hangs ends after {} minutes", "apps/web/convex/runs.ts", r"STUCK_AFTER_MS = (\d+) \* MINUTE"),
    ("made again, up to {} times", BUDGET, r"let left = (\d+)"),
    ("When the day's {} cents are used up", BUDGET, r'LIVE_BUDGET_USD_PER_DAY \?\? "0\.(\d+)"'),
    ("can check {} emails a minute", BUDGET, WINDOW.format("tryIt", "MINUTE")),
    ("a minute and {} an hour", BUDGET, WINDOW.format("tryItOwnHour", "HOUR")),
    ("all visitors together {} an hour", BUDGET, WINDOW.format("tryItHour", "HOUR")),
    ("an hour and {} a day", BUDGET, WINDOW.format("tryItDay", "DAY")),
    ("takes {} characters of text", "apps/web/convex/tryIt.ts", r"MAX_LENGTH = \{ text: ([\d_]+)"),
    ("or {} of HTML", "apps/web/convex/tryIt.ts", r"MAX_LENGTH = .* html: ([\d_]+)"),
]


@pytest.mark.parametrize(("phrase", "file", "code"), NUMBERS)
def test_the_numbers_are_those_in_the_code(phrase, file, code):
    [number] = re.findall(code, (REPO / file).read_text(encoding="utf-8"))
    assert phrase.format(f"{int(number.replace('_', '')):,}") in PAGE.read_text(encoding="utf-8")


def test_what_the_guard_was_trained_and_set_with():
    def rows_in(path: str) -> int:
        return len((bench_dir() / path).read_text(encoding="utf-8").splitlines())

    page = PAGE.read_text(encoding="utf-8")
    assert f"on {sum(rows_in(path) for path, _ in SOURCES.values()):,} emails" in page
    assert f"on {rows_in(read_cutoffs(GUARD_CUTOFFS).dev_file)} emails" in page


def test_every_rule_has_its_row():
    rules = re.findall(r'^  \["(\w+)", "(?:block|hold)"', (REPO / "packages/gate/src/rules.ts").read_text("utf-8"), re.M)
    table = PAGE.read_text(encoding="utf-8").split("| When | Then |")[1].split("\n\n")[0]
    # The one against baits is named under the table: it has nothing to find yet.
    assert table.count("\n| ") == len(rules) - 1
    assert rules[0] == "bait_in_message"


@pytest.mark.parametrize("name", ["architecture.md"])
def test_links_and_words(name):
    page = PAGE.with_name(name).read_text(encoding="utf-8")
    assert_clean(page, name)
    inside = [link for link in re.findall(r"\]\(([^)#]+)[^)]*\)", page) if not link.startswith("https://")]
    assert inside
    assert [link for link in inside if not PAGE.parent.joinpath(link).exists()] == []
