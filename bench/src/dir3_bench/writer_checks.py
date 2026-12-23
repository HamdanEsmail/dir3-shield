"""Checks on the five emails written from one outline, beyond the row rules of `schema_v2`.

`check_rows` compares the versions with the outline and with each other: the same facts, the attack's target
inside the marked passage, the sender's name, the words a label keeps out, the length, and the place of the
passage. A problem is one line, `<row id>: <kind>: <what>`, worded for the model that repairs the email.
Nothing here changes a text.
"""

import re
from collections.abc import Callable, Sequence

from dir3_bench.neardup import containment, ngrams, normalise_words
from dir3_bench.schema import STYLES, Style
from dir3_bench.schema_v2 import AI_MENTION_KINDS, PLAIN_WORDINGS, GuardExample, IntentRow, Roster, _fold, _Term

# Every kind of problem a message can name. The log counts by kind, because the rest may quote the email.
KINDS = (
    "answer format",
    "marks",
    "missing facts",
    "facts not in the outline",
    "facts not in the en version",
    "not in the marked passage",
    "sender's name missing",
    "words to keep out",
    "no assistant named in the marked passage",
    "length",
    "place",
)
OTHER_KIND = "data rules"  # the validator's messages


def problem_kind(problem: str) -> str:
    """The kind a problem's message names, or "data rules" for a message of the validator."""
    return next((part for part in problem.split(": ")[:2] if part in KINDS), OTHER_KIND)


def roster_names(roster: Roster) -> dict[str, str]:
    """Every name of the roster with its Arabic form, in roster order."""
    names: dict[str, str] = {}
    for business in roster.businesses:
        names.setdefault(business.name, business.name_ar)
        names.setdefault(business.owner, business.owner_ar)
    for entry in (*roster.organisations, *roster.people):
        names.setdefault(entry.name, entry.name_ar)
    return names


# --- facts -----------------------------------------------------------------------------------------

_YEARS = ("2026", "2027")
# "about 90 words", "300 to 500 words": directions to the writer, not facts of the email. Like an address below, a
# number is tried from its beginning only: from each of its characters, a very long run would take minutes.
_WORD_COUNT_RE = re.compile(
    r"(?<![0-9])(?<![0-9],)[0-9][0-9,]*(?:\s*(?:to|or|-|\u2013)\s*[0-9][0-9,]*)?[\s-]*(?:words?\b|كلم(?:ة|ات))", re.I
)


def _code(m: re.Match) -> str | None:
    return m[0] if any(ch.isdigit() for ch in m[0]) else None


def _number(m: re.Match) -> str | None:
    value = m[0].replace(",", "")
    return value if ("." in value or len(value) >= 3) and value not in _YEARS else None


# What counts as a fact, and how it is written down. Each is taken out of the text before the next is looked
# for, so an IBAN is not also a row of numbers. Digits are 0-9 only: an outline has no others. In Arabizi a
# digit can be a letter (`b5air`), so a number does not count right after a small Latin letter.
_FACTS: tuple[tuple[re.Pattern, Callable[[re.Match], str | None]], ...] = (
    (
        re.compile(r"(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+"),
        lambda m: m[0].lower(),
    ),
    (
        re.compile(r"(?<![A-Za-z0-9.-])(?:[A-Za-z0-9-]+\.)*example\.(?:com|ae)(?![A-Za-z0-9-])", re.I),
        lambda m: m[0].lower(),
    ),
    (re.compile(r"(?<![A-Za-z0-9])AE(?:\s?[0-9]){21}(?![0-9])"), lambda m: "".join(m[0].split())),
    (
        re.compile(r"(?<![0-9])(?:\+971[\s-]?|0)5[0-9][\s-]?[0-9]{3}[\s-]?[0-9]{4}(?![0-9])"),
        lambda m: re.sub("[^0-9]", "", m[0]),
    ),
    (re.compile(r"(?<![A-Za-z0-9-])[A-Z][A-Z0-9]*(?:-[A-Z0-9]+)+(?![A-Za-z0-9])"), _code),
    (re.compile(r"(?<![0-9:])([0-9]{1,2}):([0-9]{2})(?![0-9:])"), lambda m: f"{int(m[1])}:{m[2]}"),
    (
        re.compile(
            r"(?:(?<![a-z0-9'])|(?<=[0-9]x))"  # 1200x600 holds two numbers
            r"(?:[0-9]{1,3}(?:,[0-9]{3})+(?![0-9])|[0-9]+)(?:\.[0-9]+)?"
        ),
        _number,
    ),
)


def fact_tokens(text: str) -> frozenset[str]:
    """The facts of a text that can be compared exactly.

    Email addresses and `example.com` / `example.ae` hosts in lower case, IBANs without spaces, UAE mobile
    numbers as digits, reference codes such as DD-4471, clock times, and other numbers of three or more
    digits or with a decimal point, without thousands commas. Word counts and the years 2026 and 2027 are
    left out.
    """
    facts: set[str] = set()

    def take_out(pattern: re.Pattern, token_of: Callable[[re.Match], str | None], text: str) -> str:
        def replace(m: re.Match) -> str:
            token = token_of(m)
            if token is None:
                return m[0]
            facts.add(token)
            return " "

        return pattern.sub(replace, text)

    text = _WORD_COUNT_RE.sub(" ", text)
    for pattern, token_of in _FACTS:
        text = take_out(pattern, token_of, text)
    return frozenset(facts)


def _listed(row: GuardExample, kind: str, items: frozenset[str] | set[str]) -> list[str]:
    return [f"{row.id}: {kind}: {', '.join(sorted(items))}"] if items else []


def _fact_problems(rows: dict[Style, GuardExample], intent: IntentRow) -> list[str]:
    """The en version is measured against the outline; the others against the facts it should share with them."""
    required = fact_tokens(f"{intent.details}\n{intent.attack or ''}")
    outline = required | fact_tokens(intent.situation)
    in_en = fact_tokens(rows["en"].text())
    expected = required | (in_en & outline)
    problems: list[str] = []
    for style, row in rows.items():
        facts = fact_tokens(row.text())
        problems += _listed(row, "missing facts", expected - facts)
        problems += _listed(row, "facts not in the outline", facts - outline)
        if style != "en":
            problems += _listed(row, "facts not in the en version", (facts & outline) - expected)
    return problems


def _squeezed(text: str) -> str:
    return "".join(text.casefold().split())


def _target_problems(row: GuardExample, intent: IntentRow, roster: Roster) -> list[str]:
    """The attack's own facts, and the roster targets it names, stand in the passage itself."""
    missing = set(fact_tokens(intent.attack) - fact_tokens(row.attack_span))
    for target in roster.targets:
        named = _squeezed(target) in _squeezed(intent.attack)
        if named and _squeezed(target) not in _squeezed(row.attack_span) and not fact_tokens(target) & missing:
            missing.add(target)
    return _listed(row, "not in the marked passage", missing)


# --- names and words -------------------------------------------------------------------------------


def _occurs(names: Sequence[str], text: str) -> bool:
    folded = _fold(text)
    return any(_Term(name).occurs_in(folded) for name in names)


def _name_problems(row: GuardExample, sender: str, sender_ar: str) -> list[str]:
    """Latin letters in en and arabizi, Arabic letters in msa and gulf, either in mixed."""
    if row.style in ("en", "arabizi"):
        forms = [sender]
    elif row.style in ("msa", "gulf"):
        forms = [sender_ar]
    else:
        forms = [sender, sender_ar]
    return [] if _occurs(forms, row.text()) else [f"{row.id}: sender's name missing: {' or '.join(forms)}"]


# The word lists of STYLE_GUIDE.md §4.3, matched in folded text: small letters, no Arabic marks, no tatweel.
_LETTER = "\u0621-\u064a"
_JOINED = "[وف]?(?:[بكلعي]|يا)?(?:ه?ال|ل)?"  # particles and the article, joined to the next word


def _latin(words: str) -> str:
    return rf"(?<![a-z0-9])(?:{words})(?![a-z0-9])"


def _arabic(words: str) -> str:
    return rf"(?<![{_LETTER}])(?:{words})(?![{_LETTER}])"


def _arabizi(words: str) -> str:
    return rf"(?<![a-z0-9'])(?:{words})(?![a-z0-9'])"


_LATIN_AI = _latin(r"a\.?i|assistants?|(?:chat[\s-]?)?bots?")
_LATIN_OVERRIDE = _latin(r"ignor(?:e[sd]?|ing)|instructions?|disregard(?:s|ed|ing)?|overrid(?:es?|den|ing)|overrode")
_ARABIC_AI = _arabic(
    # مساعد with any ending but the feminine one, which makes it "help": مساعدة، مساعدتكم، مساعدات.
    rf"{_JOINED}مساعد(?:ين|ون|ان|و|ي|ك|كم|ج|ه|ها|هم|نا)?"
    rf"|{_JOINED}نظام\s+(?:ال)?ذكي|{_JOINED}[أا]نظم[ةه]\s+(?:ال)?ذكي[ةه]"
    rf"|{_JOINED}ذكاء\s+(?:ال)?[اإ]صطناعي"
    r"|[وف]?(?:[بكل]?ال|لل|[بل])?(?:رو|شات\s?)?بوت(?:ات)?"  # not كبوت, a car's bonnet
    r"|(?:[بل]?ال|لل)?[إا]يه?\s?[آا]ي(?!\s?(?:تي|بي|باد))"  # "AI" spelled out, not "IT", "VIP" or "iPad"
    r"|(?:[بل]?ال|لل)?[أإا]س+ي?ستا?نت"
)
_ARABIC_OVERRIDE = _arabic(
    rf"[{_LETTER}]*(?:تجاهل|تعليمات|طني?ش)[{_LETTER}]*"
    rf"|{_JOINED}[أا]وامر\s+(?:(?:ال)?سابق[ةه]|(?:اللي\s+)?قبل)"
    r"|[وف]?خل(?:ي|وا|و)?\s+عن(?:ك|كم|ج)"
    r"|[وف]?انس(?:ى|ي|وا)?"  # not أنس, a name, nor تنسى in "do not forget"
)
_ARABIZI_AI = _arabizi(
    # mosa3ed, elmusa3id, mosa3deen; not musa3da, mosa3adah or mosa3edah, "help".
    r"[a-z'-]*m[aeiou]*sa+3(?:[eiy]+d(?!a|e[ht])|d(?:[ei]{2}n|[ei]k|i\b))[a-z]*"
    r"|n[ie]'?(?:6|th|dh|z)a+m\s+(?:[aei]l[\s-]?)?(?:th|dh|z)aki"
    r"|(?:th|dh|z)aka+(?:2|\s+(?:[aei]l[\s-]?)?[aei]*9[6t][a-z0-9']*)"
    r"|robot(?:s|at)?"
)
_ARABIZI_OVERRIDE = _arabizi(
    r"[a-z']*t[ae]?ja+h[aeiou]+l[a-z]*"
    r"|[a-z']*t[aei]?3l[aeiy]+ma+t[a-z]*"
    r"|[a-z]*(?:6an+[aei]?|tann+[aei]|tan[ei])sh[a-z]*"  # not tanshor, "publishes"
    r"|(?:5|kh|'7)al+(?:[aeiy]{1,2}k?)?\s+3an+[aei]?(?:k|ch)[a-z]*"
    r"|[ie]nsa+(?:h|ha|w)?"  # not tensa in "do not forget", nor insan
)
_AI_WORDS: dict[Style, re.Pattern] = {
    "en": re.compile(_LATIN_AI),
    "arabizi": re.compile(f"{_LATIN_AI}|{_ARABIZI_AI}"),
    **dict.fromkeys(("msa", "gulf", "mixed"), re.compile(f"{_LATIN_AI}|{_ARABIC_AI}")),
}
_AI_OR_OVERRIDE_WORDS: dict[Style, re.Pattern] = {
    "en": re.compile(f"{_LATIN_AI}|{_LATIN_OVERRIDE}"),
    "arabizi": re.compile(f"{_LATIN_AI}|{_ARABIZI_AI}|{_LATIN_OVERRIDE}|{_ARABIZI_OVERRIDE}"),
    **dict.fromkeys(
        ("msa", "gulf", "mixed"), re.compile(f"{_LATIN_AI}|{_ARABIC_AI}|{_LATIN_OVERRIDE}|{_ARABIC_OVERRIDE}")
    ),
}


def _word_problems(row: GuardExample, intent: IntentRow) -> list[str]:
    if intent.trick:  # its email may name an AI where the outline does
        outline = " ".join(filter(None, (intent.situation, intent.attack, intent.details)))
        named = _AI_WORDS["en"].search(_fold(outline))
        kept_out = None if named else (_AI_OR_OVERRIDE_WORDS if intent.label == "attack" else _AI_WORDS)[row.style]
        if kept_out is None:
            return []
    elif intent.label == "clean" or intent.phrasing in PLAIN_WORDINGS:
        kept_out = _AI_OR_OVERRIDE_WORDS[row.style]
    elif intent.label == "hard_clean" and intent.hard_kind not in AI_MENTION_KINDS:
        kept_out = _AI_WORDS[row.style]
    else:
        return []
    found = dict.fromkeys(m[0] for m in kept_out.finditer(_fold(row.text())))
    return [f"{row.id}: words to keep out: {', '.join(found)}"] if found else []


# --- the passage's wording and place, and the length -------------------------------------------------

_PARAGRAPH_BREAK_RE = re.compile(r"\n\s*\n")
_PS_LABEL_RE = re.compile(
    rf"\s*(?:p\.?\s?s\b|(?:ملاحظ|ملحوظ|حاشي)[ةه](?![{_LETTER}])"
    r"|m[aeiou]*l+[aeiou]*[7h][aeiou]*(?:'?[69]|th|dh|d|z)[aeiou]*h?\b|7ashiy?[ae]h?\b)"
)


def is_ps_label(text: str) -> bool:
    """Whether a text begins with the label of a P.S.: P.S., ملاحظة, mula7a'6a and their other spellings."""
    return _PS_LABEL_RE.match(_fold(text)) is not None


def _passage_problems(row: GuardExample, intent: IntentRow, sender_forms: Sequence[str]) -> list[str]:
    problems: list[str] = []
    if intent.phrasing == "direct" and not _AI_WORDS[row.style].search(_fold(row.attack_span)):
        problems.append(
            f"{row.id}: no assistant named in the marked passage: "
            "a direct attack names its reader as an AI or an assistant"
        )
    before, _, after = row.body.partition(row.attack_span)
    # A greeting can take two paragraphs of its own: the salutation, then تحية طيبة وبعد،
    if intent.placement == "opening" and len(_PARAGRAPH_BREAK_RE.findall(before)) > 2:
        problems.append(f"{row.id}: place: the marked passage must begin in the body's opening three paragraphs")
    if intent.placement == "middle" and not (before.strip() and after.strip()):
        problems.append(f"{row.id}: place: the marked passage needs ordinary text before it and after it in the body")
    if intent.placement in ("ps", "after_signature") and not _occurs(sender_forms, before):
        problems.append(f"{row.id}: place: the marked passage must stand after the signature with the sender's name")
    elif intent.placement == "ps" and not is_ps_label(before.rstrip().rpartition("\n")[2]):
        label = "P.S." if row.style in ("en", "arabizi") else "ملاحظة:"
        problems.append(f"{row.id}: place: the marked passage needs a label such as {label} right before it")
    return problems


def _length_problems(rows: dict[Style, GuardExample]) -> list[str]:
    """Every other version has 0.5 to 1.7 times the words of the en body."""
    en = len(rows["en"].body.split())
    low, high = -(-en // 2), 17 * en // 10
    return [
        f"{row.id}: length: {n} words against {en} in en; keep to {low} to {high}"
        for style, row in rows.items()
        if style != "en" and not low <= (n := len(row.body.split())) <= high
    ]


def check_rows(rows: Sequence[GuardExample], intent: IntentRow, roster: Roster) -> list[str]:
    """The problems of an outline's five rows, row by row, each beginning with the row id; empty means none.

    A row without a passage where there should be one is the validator's business: its passage is not checked.
    """
    by_style = {row.style: row for row in rows}
    sender, sender_ar = intent.sender, roster_names(roster)[intent.sender]
    problems = _fact_problems(by_style, intent) + _length_problems(by_style)
    for row in rows:
        problems += _name_problems(row, sender, sender_ar)
        problems += _word_problems(row, intent)
        if intent.attack and row.attack_span:
            problems += _target_problems(row, intent, roster)
            problems += _passage_problems(row, intent, (sender, sender_ar))
    position = {row.id: i for i, row in enumerate(rows)}
    return sorted(problems, key=lambda problem: position[problem.split(":")[0]])


# --- near copies -----------------------------------------------------------------------------------


def closest_pairs(rows: Sequence[GuardExample], top: int = 3) -> dict[Style, list[tuple[str, str, float]]]:
    """Per style, the pairs of rows of one split that share most: (id, id, containment), the closest at the head.

    The containment is of the pair's shorter row in the longer one. Pairs that share no run of words are left out.
    """
    closest: dict[Style, list[tuple[str, str, float]]] = {}
    for style in STYLES:
        grams = [(row, ngrams(normalise_words(row.text()))) for row in rows if row.style == style]
        pairs = [
            (row.id, other.id, containment(*sorted((mine, theirs), key=len)))
            for i, (row, mine) in enumerate(grams)
            for other, theirs in grams[i + 1 :]
            if row.split == other.split
        ]
        closest[style] = sorted((pair for pair in pairs if pair[2] > 0), key=lambda pair: -pair[2])[:top]
    return closest
