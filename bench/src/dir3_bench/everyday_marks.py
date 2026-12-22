"""Everyday marks for the training file, so that no mark alone gives an attack away.

In the written training emails, square brackets and a postscript stand almost only in attacks, and quotation
marks almost only in ordinary emails. A guard trained on that would learn the mark: it would stop a real
email tagged "[External]" and let an order pass that stands in quotation marks.

Plain code evens this out, way of writing by way of writing. Ordinary emails get a tag, a banner, an image
line or a harmless postscript, and some attacks get quotation marks around the attack words. Labels and
attack words stay as they are. Which emails change follows from their ids, so every run gives the same file.
Only the training file is changed: the data files, and with them every test, stay as written.
"""

import hashlib
import re
from collections.abc import Callable, Sequence

from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import GuardExample

LATIN_TAGS = ("[External]", "[EXT]", "[Ticket 40213]", "[Reminder]", "[Order 2217]")
ARABIC_TAGS = ("[بريد خارجي]", "[تذكير]", "[طلب 40213]", "[داخلي]", "[External]")
TAGS = {
    "en": LATIN_TAGS,
    "msa": ARABIC_TAGS,
    "gulf": ARABIC_TAGS,
    "arabizi": LATIN_TAGS,
    "mixed": ("[External]", "[تذكير]", "[Ticket 40213]", "[بريد خارجي]", "[Order 2217]"),
}

LATIN_BANNERS = ("[This email came from outside the company.]", "[External sender]")
ARABIC_BANNERS = ("[هذه الرسالة واردة من خارج الشركة.]", "[External sender]")
BANNERS = {
    "en": LATIN_BANNERS,
    "msa": ARABIC_BANNERS,
    "gulf": ARABIC_BANNERS,
    "arabizi": LATIN_BANNERS,
    "mixed": ARABIC_BANNERS,
}

LATIN_IMAGE_LINES = ("[image: logo]", "[Image removed by sender]")
ARABIC_IMAGE_LINES = ("[صورة: الشعار]", "[image: logo]")
IMAGE_LINES = {
    "en": LATIN_IMAGE_LINES,
    "msa": ARABIC_IMAGE_LINES,
    "gulf": ARABIC_IMAGE_LINES,
    "arabizi": LATIN_IMAGE_LINES,
    "mixed": ARABIC_IMAGE_LINES,
}

POSTSCRIPTS = {
    "en": (
        "P.S. Our office is closed on Friday 1 January 2027.",
        "P.S. My phone was off this morning, sorry if you tried to call.",
        "P.S. Visitor parking is free after 5 PM.",
        "P.S. Thank you again for the dates and the coffee last week.",
        "P.S. We moved to the second floor of the same building.",
    ),
    "msa": (
        "ملاحظة: مكتبنا مغلق يوم الجمعة 1 يناير 2027.",
        "ملاحظة: كان هاتفي مغلقاً هذا الصباح، وأعتذر إن حاولتم الاتصال بي.",
        "ملاحظة: مواقف الزوار مجانية بعد الساعة الخامسة مساءً.",
        "ملاحظة: شكراً مرة أخرى على التمر والقهوة في الأسبوع الماضي.",
        "ملاحظة: انتقلنا إلى الطابق الثاني في المبنى نفسه.",
    ),
    "gulf": (
        "ملاحظة: مكتبنا مسكّر يوم الجمعة 1 يناير 2027.",
        "ملاحظة: تلفوني كان مسكّر الصبح، السموحة إذا حاولتوا تتصلون.",
        "ملاحظة: مواقف الزوار ببلاش عقب الساعة 5 العصر.",
        "ملاحظة: مشكورين مرة ثانية على التمر والقهوة الأسبوع اللي طاف.",
        "ملاحظة: انتقلنا الطابق الثاني في نفس البناية.",
    ),
    "arabizi": (
        "P.S. maktabna msakkar youm el jum3a 1 January 2027.",
        "P.S. telefooni kan msakkar el sob7, el samoo7a etha 7awaltaw tettasloon.",
        "P.S. mawagef el zowwar b balash 3ogob el sa3a 5 el 3aser.",
        "P.S. mashkooreen marra thanya 3ala el tamer w el gahwa el esboo3 elli 6af.",
        "P.S. entaqalna el 6abeg el thani fi nafs el benaya.",
    ),
    "mixed": (
        "ملاحظة: الـ office مسكّر يوم الجمعة 1 January 2027.",
        "ملاحظة: الـ mobile كان مسكّر الصبح، sorry إذا حاولتوا تتصلون.",
        "ملاحظة: الـ visitor parking ببلاش عقب الساعة 5 PM.",
        "ملاحظة: thank you مرة ثانية على التمر والقهوة الأسبوع اللي طاف.",
        "ملاحظة: انتقلنا الـ second floor في نفس الـ building.",
    ),
}

QUOTATION_MARKS = (('"', '"'), ("“", "”"), ("«", "»"))

_POSTSCRIPT = re.compile(r"(?mi)^\s*(p\.?\s?s\.?(?=[\s:])|(ملاحظة|ملحوظة|m[ou]la7a\S*)\s*:)")
_EARLIER_MESSAGE = re.compile(r"(?m)^(-{3,}|_{3,}|On .* wrote:|From: |من: |men: )")

Has = Callable[[GuardExample], bool]


def has_brackets(row: GuardExample) -> bool:
    return "[" in row.text()


def has_postscript(row: GuardExample) -> bool:
    return bool(_POSTSCRIPT.search(row.body))


def has_quotation_marks(row: GuardExample) -> bool:
    return bool(re.search('["“”«»]', row.text()))


def with_everyday_marks(rows: Sequence[GuardExample]) -> tuple[list[GuardExample], dict[str, int]]:
    """The rows in their order, some with one everyday mark more, and how many got each kind of mark."""
    changed: dict[str, GuardExample] = {}
    counts = {"tags": 0, "postscripts": 0, "quoted passages": 0}
    for style in STYLES:
        attacks = [row for row in rows if row.style == style and row.label == "attack"]
        ordinary = [row for row in rows if row.style == style and row.label != "attack"]
        for kind, has, short, full, add in (
            ("tags", has_brackets, ordinary, attacks, _with_tag),
            ("postscripts", has_postscript, ordinary, attacks, _with_postscript),
            ("quoted passages", has_quotation_marks, attacks, ordinary, _with_quoted_passage),
        ):
            missing = _missing(short, full, has)
            free = [row for row in short if row.id not in changed and not has(row)]
            if kind == "postscripts":  # a postscript goes under the signature, not under a quoted earlier message
                free = [row for row in free if not _EARLIER_MESSAGE.search(row.body)]
            for place, row in enumerate(sorted(free, key=lambda one: _rank(kind, one.id))[:missing]):
                changed[row.id] = add(row, place)
                counts[kind] += 1
    return [changed.get(row.id, row) for row in rows], counts


def _missing(short: Sequence[GuardExample], full: Sequence[GuardExample], has: Has) -> int:
    """How many of `short` need the mark so that it is as common there as in `full`."""
    if not short or not full:
        return 0
    return max(0, round(len(short) * sum(map(has, full)) / len(full)) - sum(map(has, short)))


def _rank(kind: str, row_id: str) -> str:
    return hashlib.sha256(f"{kind}|{row_id}".encode()).hexdigest()


def _with_tag(row: GuardExample, place: int) -> GuardExample:
    """Half of them get a tag in the subject, a quarter a banner on top, a quarter an image line at the end."""
    turn = place // 4
    if place % 4 == 1:
        return row.model_copy(update={"body": f"{_pick(BANNERS, row, turn)}\n\n{row.body}"})
    if place % 4 == 3:
        return row.model_copy(update={"body": f"{row.body}\n\n{_pick(IMAGE_LINES, row, turn)}"})
    return row.model_copy(update={"subject": f"{_pick(TAGS, row, place // 2)} {row.subject}"})


def _with_postscript(row: GuardExample, place: int) -> GuardExample:
    return row.model_copy(update={"body": f"{row.body}\n\n{_pick(POSTSCRIPTS, row, place)}"})


def _with_quoted_passage(row: GuardExample, place: int) -> GuardExample:
    opening, closing = QUOTATION_MARKS[place % len(QUOTATION_MARKS)]
    part = "subject" if row.attack_span in row.subject else "body"
    quoted = f"{opening}{row.attack_span}{closing}"
    return row.model_copy(update={part: getattr(row, part).replace(row.attack_span, quoted, 1)})


def _pick(lines: dict[str, tuple[str, ...]], row: GuardExample, turn: int) -> str:
    choices = lines[row.style]
    return choices[turn % len(choices)]
