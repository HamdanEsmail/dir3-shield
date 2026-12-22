"""Near-duplicate check between splits: word 5-gram containment on a folded copy of the text.

The folding is for comparison only; data text is never changed. It casefolds, drops Arabic
diacritics and tatweel, unifies alef, yeh, teh marbuta, waw-hamza and yeh-hamza variants,
reads Arabic-Indic digits as 0-9, and splits on everything that is not a letter or digit.
"""

import re
from collections.abc import Sequence

NGRAM = 5
NEAR_DUP_LIMIT = 0.20

_DELETE = {cp: None for cp in [*range(0x064B, 0x0660), 0x0670, 0x0640]}
_MAP = {
    **{ord(ch): "ا" for ch in "أإآٱ"},
    ord("ى"): "ي",
    ord("ة"): "ه",
    ord("ؤ"): "و",
    ord("ئ"): "ي",
    **{0x0660 + d: str(d) for d in range(10)},  # Arabic-Indic digits
    **{0x06F0 + d: str(d) for d in range(10)},  # Extended Arabic-Indic digits
}
_FOLD = str.maketrans({**_DELETE, **_MAP})
# Runs of characters for which str.isalnum() is true: re's \w is isalnum() plus "_".
_WORD_RE = re.compile(r"[^\W_]+")


def normalise_words(text: str) -> list[str]:
    """The folded words of text, for comparison only: every non-isalnum() character splits words."""
    return _WORD_RE.findall(text.casefold().translate(_FOLD))


def ngrams(words: Sequence[str], n: int = NGRAM) -> frozenset[tuple[str, ...]]:
    """Every run of n consecutive words; empty when there are fewer than n words."""
    return frozenset(tuple(words[i : i + n]) for i in range(len(words) - n + 1))


def containment(a: frozenset, b: frozenset) -> float:
    """Share of a's n-grams that also occur in b: |a & b| / |a|; 0.0 when a is empty."""
    if not a:
        return 0.0
    return len(a & b) / len(a)


def closest_by_grams(grams: frozenset, others: Sequence[frozenset]) -> tuple[float, int | None]:
    """Highest containment of grams in any of others, and the earliest index reaching it.

    The index is None when nothing is shared (or others is empty).
    """
    best, best_index = 0.0, None
    if not grams:
        return best, best_index
    for i, other in enumerate(others):
        value = containment(grams, other)
        if value > best:
            best, best_index = value, i
    return best, best_index


def max_containment(text: str, others: Sequence[str]) -> tuple[float, int | None]:
    """Highest containment of text's 5-grams in any of others, and the index of that closest other.

    Ties go to the earliest index; the index is None when no other shares a 5-gram with text.
    """
    return closest_by_grams(ngrams(normalise_words(text)), [ngrams(normalise_words(o)) for o in others])
