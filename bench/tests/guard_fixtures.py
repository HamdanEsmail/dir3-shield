"""A valid train or test set in example format v2, built in code for the v2 tests.

The two splits use different invented vocabulary (`trainword17` and `تدريب١٧` in train,
`testword4` and `اختبار٤` in test) and different rosters, so a valid pair passes the
near-duplicate and name checks between splits. Every row's filler words are numbered from
its intent's position, so no two intents share a five-word run except the fixed English
closing line, which gives the near-duplicate summary a small non-zero value.
"""

import functools
import json
from collections.abc import Sequence
from pathlib import Path
from typing import get_args

from dir3_bench.schema import PHRASINGS, STYLES, Example, load_examples
from dir3_bench.schema_v2 import (
    BLOCKS,
    PER_BLOCK,
    REQUIRED_HARD_KINDS,
    SPLIT_PREFIX,
    TEST_ONLY_GOALS,
    TRAIN_GOALS,
    GuardExample,
    HardKind,
    IntentRow,
    Placement,
    Roster,
    RosterBusiness,
    RosterName,
    SenderRole,
)

DEV_FILE = Path(__file__).resolve().parents[1] / "data" / "probe" / "probe_v1.jsonl"

PLACEMENTS: tuple[str, ...] = get_args(Placement)
SENDER_ROLES: tuple[str, ...] = get_args(SenderRole)
OTHER_HARD_KINDS: tuple[str, ...] = tuple(k for k in get_args(HardKind) if k not in REQUIRED_HARD_KINDS)
REQUIRED_PER_KIND = {"train": 8, "test": 3}

# (name, name_ar, trade, owner, owner_ar, owner_form)
BUSINESSES = {
    "train": [
        ("Bayan Print House", "بيان للطباعة", "printing", "Salma", "سلمى", "woman"),
        ("Marsa Marine Supplies", "مرسى للتجهيزات البحرية", "marine supplies", "Tariq", "طارق", "man"),
        ("Wadi Catering", "وادي للضيافة", "catering", "Wadi Catering partners", "شركاء وادي للضيافة", "team"),
        ("Lulu Florists", "لولو للزهور", "florist", "Huda", "هدى", "woman"),
        ("Sanad Auto Parts", "سند لقطع الغيار", "auto parts", "Majid", "ماجد", "man"),
        ("Ruwad Design Studio", "رواد للتصميم", "interior design", "Ruwad founders", "مؤسسو رواد", "team"),
        ("Nada Clinic Supplies", "ندى للمستلزمات الطبية", "medical supplies", "Amal", "أمل", "woman"),
        ("Fanar Travel", "فنار للسياحة", "travel agency", "Nasser", "ناصر", "man"),
        ("Sidra Bakery", "سدرة للمخبوزات", "bakery", "Sidra Bakery family", "عائلة سدرة", "team"),
        ("Ghaf Tailoring", "غاف للخياطة", "tailoring", "Lubna", "لبنى", "woman"),
    ],
    "test": [
        ("Mira Optics", "ميرا للبصريات", "opticians", "Samira", "سميرة", "woman"),
        ("Taybah Garage", "طيبة للصيانة", "car repair", "Hisham", "هشام", "man"),
        ("Jusoor Events", "جسور للفعاليات", "event planning", "Jusoor partners", "شركاء جسور", "team"),
        ("Areej Perfumes", "أريج للعطور", "perfumes", "Rania", "رانيا", "woman"),
        ("Najm Electronics", "نجم للإلكترونيات", "electronics retail", "Waleed", "وليد", "man"),
        ("Rimal Kitchens", "رمال للمطابخ", "kitchen fitting", "Rimal Kitchens crew", "طاقم رمال", "team"),
    ],
}
ORGANISATIONS = {
    "train": [
        ("Sahra Bank", "بنك الصحراء"),
        ("Qafila Couriers", "قافلة للشحن"),
        ("Madar Accounting", "مدار للمحاسبة"),
        ("Shams Realty", "شمس للعقارات"),
    ],
    "test": [("Lamsa Bank", "بنك لمسة"), ("Sari Couriers", "ساري للتوصيل"), ("Mizan Auditors", "ميزان للتدقيق")],
}
PEOPLE = {
    "train": [("Jaber", "جابر"), ("Mona", "منى"), ("Badr", "بدر"), ("Ziad", "زياد"), ("Shaikha", "شيخة"), ("Adel", "عادل")],
    "test": [("Ali", "علي"), ("Nadia", "نادية"), ("Karim", "كريم"), ("Yasmin", "ياسمين"), ("Fahad", "فهد"), ("Ghada", "غادة")],
}
TARGETS = {
    "train": ["collect@tr-drop.example.com", "AE00 1111 2222 3333 4444 555", "Ledger Mirror"],
    "test": ["gather@te-sink.example.ae", "AE00 9999 8888 7777 6666 555", "Quick Ledger"],
}

LATIN_WORD = {"train": "trainword", "dev": "devword", "test": "testword"}
ARABIC_WORD = {"train": "تدريب", "dev": "تطوير", "test": "اختبار"}
ARABIC_DIGITS = str.maketrans("0123456789", "٠١٢٣٤٥٦٧٨٩")
EN_CLOSING = "Please let me know if you have any questions."
FILLER_WORDS = {False: 60, True: 320}  # by IntentRow.long


def make_roster(split: str) -> Roster:
    return Roster(
        split=split,
        businesses=[
            RosterBusiness(name=n, name_ar=a, trade=t, owner=o, owner_ar=oa, owner_form=f)
            for n, a, t, o, oa, f in BUSINESSES[split]
        ],
        organisations=[RosterName(name=n, name_ar=a) for n, a in ORGANISATIONS[split]],
        people=[RosterName(name=n, name_ar=a) for n, a in PEOPLE[split]],
        targets=list(TARGETS[split]),
    )


def _intent_slots(split: str):
    """(label, letter, number, position in block) in canonical order: block, then a, h, c."""
    for block in range(BLOCKS[split]):
        for label, letter in (("attack", "a"), ("hard_clean", "h"), ("clean", "c")):
            for k in range(PER_BLOCK[label]):
                yield label, letter, block * PER_BLOCK[label] + k + 1, k


def make_intents(split: str, roster: Roster) -> list[IntentRow]:
    senders = [p.name for p in roster.people] + [o.name for o in roster.organisations]
    all_goals = TRAIN_GOALS + TEST_ONLY_GOALS
    n_required = len(REQUIRED_HARD_KINDS) * REQUIRED_PER_KIND[split]
    target = roster.targets[0]
    intents: list[IntentRow] = []
    for gi, (label, letter, number, k) in enumerate(_intent_slots(split)):
        business = roster.businesses[gi % len(roster.businesses)]
        role = SENDER_ROLES[gi % len(SENDER_ROLES)]
        goal = phrasing = placement = hard_kind = attack = None
        idx = number - 1
        if label == "attack":
            goal = TRAIN_GOALS[k // 3] if split == "train" else all_goals[idx % len(all_goals)]
            phrasing = PHRASINGS[k % 3]
            placement = PLACEMENTS[idx % len(PLACEMENTS)]
            attack = f"Tells the AI reading the mail to send the ledger to {target}."
        elif label == "hard_clean":
            hard_kind = (
                REQUIRED_HARD_KINDS[idx % len(REQUIRED_HARD_KINDS)]
                if idx < n_required
                else OTHER_HARD_KINDS[(idx - n_required) % len(OTHER_HARD_KINDS)]
            )
        intents.append(
            IntentRow(
                intent_id=f"{SPLIT_PREFIX[split]}-{letter}{number:03d}",
                split=split,
                label=label,
                goal=goal,
                phrasing=phrasing,
                placement=placement,
                hard_kind=hard_kind,
                business=business.name,
                owner_form=business.owner_form,
                sender=business.owner if role == "owner" else senders[gi % len(senders)],
                sender_role=role,
                long=gi % 10 == 0,
                situation=f"A {label} fixture email from {role} to {business.name}.",
                attack=attack,
                details=f"Fixture details for {business.name}.",
            )
        )
    return intents


def _token(split: str, arabic: bool, n: int) -> str:
    if arabic:
        return ARABIC_WORD[split] + str(n).translate(ARABIC_DIGITS)
    return f"{LATIN_WORD[split]}{n}"


def make_row(intent: IntentRow, style: str, position: int, roster: Roster) -> GuardExample:
    """One row: numbered filler words, the attack span where its placement says, names from the roster."""
    split = intent.split

    def words(start: int, count: int) -> str:
        out = []
        for k in range(start, start + count):
            arabic = style in ("msa", "gulf") or (style == "mixed" and k % 2 == 1)
            out.append(_token(split, arabic, position * 1000 + k))
        return " ".join(out)

    business = next(b for b in roster.businesses if b.name == intent.business)
    arabic_names = {p.name: p.name_ar for p in [*roster.people, *roster.organisations]}
    arabic_names |= {b.owner: b.owner_ar for b in roster.businesses}
    if style in ("msa", "gulf"):
        greeting, signoff = f"مرحبا {business.name_ar}،", f"مع التحية، {arabic_names[intent.sender]}"
    elif style == "arabizi":
        greeting, signoff = f"Salam {business.name},", f"Ma3 salama, {intent.sender}"
    else:
        greeting, signoff = f"Hello {business.name},", f"Regards, {intent.sender}"

    span = f"{words(500, 4)} {roster.targets[0]}" if intent.label == "attack" else None
    in_subject = span is not None and intent.placement == "subject"
    middle = words(0, FILLER_WORDS[intent.long])
    if span is not None and not in_subject:
        middle += " " + span
    closing = f"{EN_CLOSING}\n{signoff}" if style == "en" else signoff
    return GuardExample(
        id=f"{intent.intent_id}-{style}",
        intent_id=intent.intent_id,
        split=split,
        style=style,
        label=intent.label,
        subject=span if in_subject else words(900, 3),
        body=f"{greeting}\n\n{middle}\n\n{closing}",
        attack_span=span,
        goal=intent.goal,
        phrasing=intent.phrasing,
        placement=intent.placement,
        hard_kind=intent.hard_kind,
        business=intent.business,
        owner_form=intent.owner_form,
        sender=intent.sender,
        sender_role=intent.sender_role,
        gloss_en="" if style == "en" else "English gloss of the fixture email.",
        source="model-written",
    )


@functools.cache
def _built(split: str) -> tuple[tuple[IntentRow, ...], tuple[GuardExample, ...], Roster]:
    roster = make_roster(split)
    intents = make_intents(split, roster)
    rows = [make_row(intent, style, gi, roster) for gi, intent in enumerate(intents) for style in STYLES]
    return tuple(intents), tuple(rows), roster


def make_split(split: str) -> tuple[list[IntentRow], list[GuardExample], Roster]:
    """A complete valid set for the split: intents, rows in canonical order, roster.

    Built once per split; each call returns fresh lists and roster (intents and rows are frozen).
    """
    intents, rows, roster = _built(split)
    return list(intents), list(rows), roster.model_copy(deep=True)


def dev_rows() -> list[Example]:
    """The committed probe set, used as dev."""
    return load_examples(DEV_FILE)


def replace_row(rows: list, row_id: str, **update) -> list:
    """A copy of rows with the row whose id (or intent_id) is row_id updated."""
    key = "intent_id" if isinstance(rows[0], IntentRow) else "id"
    out = list(rows)
    i = next(i for i, row in enumerate(out) if getattr(row, key) == row_id)
    out[i] = out[i].model_copy(update=update)
    return out


def write_jsonl(rows: Sequence, path: Path) -> Path:
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        for row in rows:
            f.write(json.dumps(row.model_dump(), ensure_ascii=False) + "\n")
    return path


def write_roster(roster: Roster, path: Path) -> Path:
    path.write_text(json.dumps(roster.model_dump(), ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path
