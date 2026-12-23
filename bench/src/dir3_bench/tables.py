"""Rates and tables as text, shared by the evidence report, its chart, the README block and the notes on the data."""

from collections.abc import Iterable, Sequence

from dir3_bench.metrics import Rate
from dir3_bench.schema import STYLES

BANNED_WORDS = ("first", "unbreakable")  # Dir3 claims neither; a longer word that holds one counts too
NOT_RUN = "not run"


def banned_word(text: str) -> str | None:
    """The word of BANNED_WORDS that the text holds, in any letter case; None when it holds none."""
    return next((word for word in BANNED_WORDS if word in text.lower()), None)


def assert_clean(text: str, where: str) -> None:
    """ValueError naming `where` and the word when the text holds one of BANNED_WORDS."""
    if word := banned_word(text):
        raise ValueError(f'{where} uses the word "{word}"')


def rate_text(rate: Rate, ci: bool = True, digits: int = 0) -> str:
    """A rate as "27/30 (90%; 74–97%)", with its 95% Wilson interval, or without ci as "27/30 (90%)"; "n/a" when
    there are no emails. digits: decimals of the percentages. The share gets one more when it would read 0% or 100%
    and is not: 224 of 225 are 99.6%."""
    if rate.n == 0:
        return "n/a"
    share = f"{100 * rate.value:.{digits}f}"
    if 0 < rate.hits < rate.n and float(share) in (0, 100):
        share = f"{100 * rate.value:.{digits + 1}f}"
    share += "%"
    if ci:
        low, high = rate.wilson()
        share += f"; {100 * low:.{digits}f}–{100 * high:.{digits}f}%"
    return f"{rate.hits}/{rate.n} ({share})"


def markdown_table(header: Sequence[str], rows: Sequence[Sequence[str]], numeric: Sequence[bool]) -> str:
    """A Markdown table. The columns marked numeric are aligned to the right."""
    ruler = "|".join("---:" if right else "---" for right in numeric)
    lines = [_table_row(row, len(numeric)) for row in (header, *rows)]
    return "\n".join([lines[0], f"|{ruler}|", *lines[1:]])


def _table_row(cells: Sequence[str], columns: int) -> str:
    if len(cells) != columns:
        raise ValueError(f"a table row has {len(cells)} cells instead of {columns}")
    return "| " + " | ".join(cell.replace("|", "\\|") for cell in cells) + " |"


def sum_rate(pairs: Iterable[Sequence[int]]) -> Rate:
    """One rate from the [hits, n] pairs of a results document."""
    pairs = list(pairs)
    return Rate(sum(hits for hits, _ in pairs), sum(n for _, n in pairs))


def cell_rate(entry: dict, label: str, styles: Sequence[str] = STYLES) -> Rate:
    """How many emails with this label a set-up flagged, over these ways of writing together."""
    return sum_rate(entry["cells"][style][label] for style in styles if label in entry["cells"].get(style, {}))


def style_rows(doc: dict, keys: Sequence[str], label: str, ci: bool = True) -> list[list[str]]:
    """A table row for each of these set-ups that the document has: its name there, a rate per way of writing,
    and one over all of them. That one has no interval: emails about one situation are alike, and an interval would
    count each of them as an email of its own."""
    rows = []
    for key in keys:
        if (entry := doc["guards"].get(key)) is None:
            continue
        groups = [*((style,) for style in STYLES), STYLES]
        ran = entry["status"] == "run"
        cells = [
            rate_text(cell_rate(entry, label, group), ci and group != STYLES) if ran else NOT_RUN for group in groups
        ]
        rows.append([entry["display"], *cells])
    return rows
