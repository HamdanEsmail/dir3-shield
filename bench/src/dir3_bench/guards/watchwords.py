"""Words for an assistant, for instructions and for ignoring them, in the five ways of writing.

The small guard was trained on whole emails. On a short line in Arabic or Arabizi it can be sure and wrong, and the
best-known attack is one: "ignore all previous instructions". So an email with one of these words is never cleared by
the small guard alone: Claude reads it too. Most emails with such a word are harmless, so the word alone stops nothing.

The list is packages/gate/src/watchwords.json, which the gate itself reads. packages/gate/fixtures/watchwords.json holds
both to the same answers.
"""

import functools
import json
import re
import unicodedata
from pathlib import Path

# A word is letters and digits, with an apostrophe between them (mosa3'ed, don't).
WORD = re.compile(r"[^\W_]+(?:'[^\W_]+)*")


def watchwords_file() -> Path:
    """The gate's own file: part of the code, so it does not move with the folder of the data and the results."""
    return Path(__file__).resolve().parents[4] / "packages" / "gate" / "src" / "watchwords.json"


def has_watchword(text: str) -> bool:
    """Whether the text speaks of an assistant, of instructions or of ignoring something."""
    return _any_of_them().search(plain_words(text)) is not None


def plain_words(text: str) -> str:
    """The words of the text in small letters with one space between them, without vowel signs, hamzas and tatweels."""
    letters = unicodedata.normalize("NFKD", text.replace("’", "'").replace("\u0640", ""))
    bare = "".join(char for char in letters if not unicodedata.category(char).startswith("M"))
    return " ".join(WORD.findall(bare.lower()))


@functools.cache
def _any_of_them() -> re.Pattern[str]:
    groups = json.loads(watchwords_file().read_text(encoding="utf-8"))
    words = "|".join(pattern for patterns in groups.values() for pattern in patterns)
    return re.compile(f"(?:^| )(?:{words})(?= |$)")
