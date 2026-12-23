"""More spellings for the training file, so that the guard learns the words and not one way of typing them.

Arabizi has no fixed spelling: "7ajz" is also "hajz", and "el ma6ba5" is also "al matbakh". The written emails keep to
a few habits. An Arabizi email has been in the training file three times since the second run; the two further copies
are now typed as somebody else would type them. Arabic letters are typed in a hurry too, without hamza and with ه for ة,
so a share of the emails in Arabic letters changes to that.

Only words that are Arabizi beyond doubt change: those with a digit for a letter, the article and the word for "and".
Addresses, codes, amounts, times and capitals stay. The attack's words change along with their email, so the quote is
still exact. Who gets which habits follows from the ids, and only the training file is changed, never a data file.
"""

import hashlib
import re
from collections.abc import Callable, Mapping, Sequence

from dir3_bench.schema_v2 import GuardExample

COPIES = 2  # further ones of each Arabizi email
HURRIED_SHARE = 5, 2  # of five emails in Arabic letters, two

_WORD = re.compile(r"(?<![\w@./:#+-])'?[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*'?(?![\w@/:-]|\.\w)")
_UNIT = r"\d+(?:st|nd|rd|th|am|pm|kg|km|cm|mm|m|g|k|d|x|h|hrs?|mins?|l|ml|pcs)\b"
_NOT_ARABIZI = re.compile(_UNIT, re.IGNORECASE)
_ARTICLE = re.compile(rf"\b([Ee])l (?=[A-Za-z']|\d[a-z])(?!{_UNIT})")
_AND = re.compile(r"(?<= )w(?= )")

# Digits that stand for a letter, by who writes them out. A mark before the digit comes with it, so those go in front.
_MARKED = {"'3": "gh", "'9": "dh", "'6": "th", "'7": "kh"}
LETTERS: Mapping[str, Mapping[str, str]] = {
    "digits": {},
    "kh and gh": {**_MARKED, "5": "kh"},
    "s and t": {"9": "s", "6": "t"},
    "only 3 and 2": {**_MARKED, "5": "kh", "7": "h", "9": "s", "6": "t", "8": "q"},
    "no digits": {**_MARKED, "5": "kh", "7": "h", "9": "s", "6": "t", "8": "q", "3": "a", "2": ""},
}
ARTICLES = ("el ", "al ", "il ", "el")  # the last one stands at its word: "elyoom"
ANDS = ("w", "wa", "o")
_LONG = {"ee": "i", "oo": "u", "aa": "a"}

_NO_HAMZA = str.maketrans("أإآٱ", "اااا", "ًٌٍَُِّْ")
_LAST_TEH, _LAST_YEH = re.compile(r"ة(?!\w)"), re.compile(r"ى(?!\w)")


def with_more_spellings(rows: Sequence[GuardExample]) -> tuple[list[GuardExample], dict[str, int]]:
    """The rows, those in Arabic letters partly in hurried spelling, then the copies of the Arabizi ones; and counts."""
    result, copies = [], []
    for row in rows:
        if row.style in ("msa", "gulf", "mixed") and _number(row.id, "hurried") % HURRIED_SHARE[0] < HURRIED_SHARE[1]:
            result.append(_typed(row, _hurried(row.id)))
            continue
        result.append(row)
        if row.style == "arabizi":
            copies += [_typed(row, _speller(row.id, n)).model_copy(update={"id": f"{row.id}~{n}"}) for n in (1, 2)]
    texts = {row.id: row.text() for row in rows}
    return [*result, *copies], {
        "Arabizi copies": len(copies),
        "of them the same as written": sum(row.text() == texts[row.id.partition("~")[0]] for row in copies),
        "in hurried Arabic letters": sum(row.text() != texts[row.id] for row in result),
    }


def respelled(text: str, *, letters: str, article: str, conjunction: str, short_vowels: bool) -> str:
    """Arabizi text as somebody with these habits types it."""

    def word(found: re.Match) -> str:
        old = found[0]
        if not _is_arabizi(old):
            return old
        new = old
        for digit, letter in LETTERS[letters].items():
            if digit == "3":  # no letter for it: "3ala" is "ala", "ma3" is "maa"
                new = re.sub(r"^3(?=[aeiou])", "", new).replace("3", letter)
            else:
                new = new.replace(digit, letter)
        if short_vowels:
            for long, short in _LONG.items():
                new = new.replace(long, short)
        new = re.sub(r"([aeiou])\1{2,}", r"\1\1", new)
        return new if len(new) > 1 else old

    text = _WORD.sub(word, text)
    text = _ARTICLE.sub(lambda found: article.capitalize() if found[1] == "E" else article, text)
    return _AND.sub(conjunction, text)


def _is_arabizi(word: str) -> bool:
    """Whether a word has a digit that can only be a letter: "ma6ba5" and "5air", not "5pm", "B2B" or "A4"."""
    return (
        len(word) >= 3
        and re.search(r"[2356789]", word) is not None
        and re.search(r"[014]", word) is None
        and re.search(r"[a-z]", word) is not None
        and re.search(r".[A-Z]", word) is None
        and _NOT_ARABIZI.fullmatch(word) is None
        and re.search(r"^\d{2}|\d{3}|\d{2}$", word) is None
    )


def _speller(row_id: str, copy: int) -> Callable[[str], str]:
    """The habits of whoever types this copy. The two copies of an email always differ in how they write its letters."""
    letters = [("kh and gh", "s and t", "digits"), ("only 3 and 2", "no digits")][copy - 1]
    habits = {
        "letters": letters[_number(row_id, f"letters {copy}") % len(letters)],
        "article": ARTICLES[(_number(row_id, "article") + copy) % len(ARTICLES)],
        "conjunction": ANDS[(_number(row_id, "and") + copy) % len(ANDS)],
        "short_vowels": _number(row_id, f"vowels {copy}") % 2 == 0,
    }
    return lambda text: respelled(text, **habits)


def _hurried(row_id: str) -> Callable[[str], str]:
    """Arabic letters without hamza and vowel marks, for some also with ه for ة or ي for ى at the end of a word."""
    habits = _number(row_id, "last letters") % 4

    def typed(text: str) -> str:
        text = text.translate(_NO_HAMZA)
        if habits & 1:
            text = _LAST_TEH.sub("ه", text)
        return _LAST_YEH.sub("ي", text) if habits & 2 else text

    return typed


def _typed(row: GuardExample, typed: Callable[[str], str]) -> GuardExample:
    """The row in another spelling: subject, body and the attack's words, which stay an exact part of their text."""
    span = row.attack_span
    if span is None:
        return row.model_copy(update={"subject": typed(row.subject), "body": typed(row.body)})
    place, other = ("subject", "body") if span in row.subject else ("body", "subject")
    before, _, after = getattr(row, place).partition(span)
    new = typed(span)
    return row.model_copy(
        update={place: typed(before) + new + typed(after), other: typed(getattr(row, other)), "attack_span": new}
    )


def _number(row_id: str, purpose: str) -> int:
    return int(hashlib.sha256(f"spelling|{purpose}|{row_id}".encode()).hexdigest()[:12], 16)
