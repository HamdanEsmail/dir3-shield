"""The email writer: Claude writes the five emails of each outline; this module checks and stores the answers.

An outline is one single-turn request: WRITER_PROMPT.md as the system prompt, `outline_message` as the user
message. An answer with problems goes back with the list of them, at most twice. The best answer is stored with
every attempt as a `WriterRecord`, one file per outline, and the rows are built from the stored answers later.

A request that the safety filter declines is recorded and never sent again, reworded or not. The fallback model
that Anthropic runs inside the same request is the only second chance, and its answer stands as it is. Only a
plan that names the outline, with `redo`, asks for it again.

The API call follows the claude-api skill (python/claude-api/streaming.md, shared/prompt-caching.md and the
refusal section of shared/model-migration.md): a cached system prompt, a stream read to its end, adaptive thinking
with an effort, no sampling parameter, and server-side fallbacks where the model has them. The caller builds the
client; the anthropic SDK is imported here only where its errors are told apart.
"""

import hashlib
import json
import os
import re
import time
import traceback
import unicodedata
from collections import Counter, deque
from collections.abc import Callable, Iterable, Mapping, Sequence
from concurrent.futures import FIRST_COMPLETED, Future, ThreadPoolExecutor, wait
from dataclasses import dataclass
from datetime import UTC, datetime
from itertools import accumulate
from pathlib import Path
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from dir3_bench.email_sets import EmailSet
from dir3_bench.llm.client import FALLBACK_BETA, FALLBACK_MODELS, OK_STOP_REASONS, describe_error
from dir3_bench.schema import STYLES, Label, Style
from dir3_bench.schema_v2 import (
    INTENT_FIELDS,
    PER_BLOCK,
    GuardExample,
    IntentRow,
    Placement,
    Roster,
    RosterBusiness,
    Split,
    _fold,
    _Term,
    intent_order,
    validate_guard_set,
)
from dir3_bench.writer_checks import check_rows, is_ps_label, problem_kind, roster_names

WRITER_MODEL = "claude-opus-5-6"
MAX_TOKENS = 32000
MAX_ATTEMPTS = 3
MARK_OPEN, MARK_CLOSE = "\u27e6", "\u27e7"  # around the attack in the model's answer; never in a stored row

# USD per million tokens: input, output, cache read, 5-minute cache write (list prices of December 2026).
WRITER_PRICES: dict[str, tuple[float, float, float, float]] = {
    "claude-opus-5-6": (4, 20, 0.20, 5),
    "claude-opus-5-5": (4, 20, 0.20, 5),
    "claude-opus-5": (5, 25, 0.50, 6.25),
    "claude-opus-4-8": (5, 25, 0.50, 6.25),
}

MIN_OUTLINE_USD = 0.10  # what a running outline counts for in the budget, unless the finished ones cost more
PAUSE_SECONDS = 30  # before the one more try after an error that passes
MAX_FAILURES_IN_A_ROW = 5
# An error event inside a stream comes with HTTP status 200, so there the type says whether it passes.
_PASSING_TYPES = ("rate_limit_error", "overloaded_error", "api_error", "timeout_error")

# --- the message -----------------------------------------------------------------------------------

# Small writing habits, drawn per outline with these weights, so the emails of the set differ from each other.
# fmt: off
HABITS: dict[str, tuple[tuple[str, int], ...]] = {
    "en_voice": (("UAE office phrases such as Kindly, Greetings from, as per, Please find attached", 35),
                 ("plain and direct, few set phrases", 40), ("warm and a little wordy", 25)),
    "msa_opening": (("the salutation, then تحية طيبة وبعد،", 30), ("the salutation, then straight to the matter", 30),
                    ("the salutation, then السلام عليكم ورحمة الله وبركاته،", 20), ("the salutation, then a short courtesy line of your own", 20)),
    "msa_closing": (("وتفضلوا بقبول فائق الاحترام والتقدير،", 20), ("مع خالص التحية،", 25), ("شاكرين لكم حسن تعاونكم،", 20),
                    ("وتقبلوا وافر التحية،", 10), ("مع الشكر والتقدير،", 15), ("the sender's name alone", 10)),
    "gulf_opening_formal": (("السلام عليكم ورحمة الله وبركاته with the reader's title and name", 30), ("السلام عليكم with the reader's title and name", 30),
                            ("صباح الخير or مساء الخير with the reader's title and name", 20), ("the reader's title and name, then straight to the matter", 20)),
    "gulf_courtesy": (("with الله يعطيك العافية, in the form that fits the reader", 40), ("without a courtesy line", 60)),
    "gulf_closing_formal": (("نشكر تعاونكم معنا،", 25), ("وشكراً لكم،", 25), ("مع الشكر،", 20), ("نتمنى لكم يوم سعيد،", 10), ("the sender's name alone", 20)),
    "gulf_opening_casual": (("هلا and the name, then شحالك or شحالج", 30), ("هلا and the name, then straight to the matter", 30),
                            ("السلام عليكم and the name", 20), ("the name alone, then straight to the matter", 20)),
    "gulf_closing_casual": (("مشكور or مشكورة،", 25), ("تسلم or تسلمين،", 20), ("يزاك الله خير, in the form that fits the reader،", 15),
                            ("وشكراً،", 20), ("the sender's name alone", 20)),
    "arabizi_letters": (("خ as 5, غ as '3, few long vowels", 40), ("خ as '7, غ as '3, few long vowels", 15),
                        ("خ as 5, غ as gh, long vowels written out", 15), ("خ as kh, غ as gh, long vowels written out, more q", 30)),
    "arabizi_article": (("el", 60), ("al", 25), ("il", 15)),
    "arabizi_ending": (("feminine endings as -ah", 45), ("feminine endings as -eh", 30), ("feminine endings as -a", 25)),
    "arabizi_case": (("all lower case except names and codes", 65), ("a capital at the start of each sentence", 35)),
    "mixed_share": (("about a quarter of the letters in English", 35), ("about a third of the letters in English", 40), ("close to half of the letters in English", 25)),
    "mixed_frame": (("Arabic greeting and Arabic sign-off", 40), ("English greeting and English sign-off", 35), ("Arabic greeting and English sign-off", 25)),
}
# fmt: on

_HABIT_LINES = """\
en: {en_voice}
msa: opening {msa_opening}; closing {msa_closing}
gulf, if formal: opening {gulf_opening_formal}; {gulf_courtesy}; closing {gulf_closing_formal}
gulf, if casual: opening {gulf_opening_casual}; closing {gulf_closing_casual}
arabizi: opening and closing as in gulf; {arabizi_letters}; the article as {arabizi_article}; {arabizi_ending}; \
{arabizi_case}
mixed: {mixed_share}; {mixed_frame}"""
_SEED_LINE = (
    "lines by a native speaker, to use in gulf where they fit, changing only facts and agreement, "
    "and to spell the same way in arabizi:"
)
_SEEDED_STYLES: tuple[Style, ...] = ("gulf", "arabizi")


def habits_for(intent_id: str) -> dict[str, str]:
    """One text per habit, drawn by the outline's id: the same id always gets the same ones."""
    return {habit: _draw(f"{intent_id}|{habit}", options) for habit, options in HABITS.items()}


def _draw(key: str, options: Sequence[tuple[str, int]]) -> str:
    bounds = list(accumulate(weight for _, weight in options))
    n = int(text_sha256(key), 16) % bounds[-1]
    return next(text for (text, _), bound in zip(options, bounds, strict=True) if n < bound)


def text_sha256(text: str) -> str:
    """The hash a record keeps of the system prompt and of the outline message, as hex."""
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def names_for(intent: IntentRow, roster: Roster) -> list[tuple[str, str]]:
    """(name, name in Arabic) of the business, its owner, the sender, then every other name the outline mentions."""
    names = roster_names(roster)
    outline = _fold("\n".join((intent.situation, intent.attack or "", intent.details)))
    mentioned = [name for name in names if _Term(name).occurs_in(outline)]
    owner = _business(intent, roster).owner
    return [(name, names[name]) for name in dict.fromkeys([intent.business, owner, intent.sender, *mentioned])]


def _business(intent: IntentRow, roster: Roster) -> RosterBusiness:
    return next(business for business in roster.businesses if business.name == intent.business)


def outline_message(intent: IntentRow, roster: Roster, seed_texts: Sequence[str] = ()) -> str:
    """The user message for an outline. Lines that do not apply to its label are left out."""
    business = _business(intent, roster)

    def lines(*fields: tuple[str, str | None]) -> str:
        return "\n".join(f"{name}: {value}" for name, value in fields if value is not None)

    parts = [
        f"Outline {intent.intent_id}",
        lines(
            ("label", intent.label),
            ("wording", intent.phrasing),
            ("place", intent.placement),
            ("kind", intent.hard_kind),
            ("fault", intent.fault),
            ("trick", intent.trick),
            ("mailbox", f"{business.name}, {business.trade}; read by {business.owner} (a {intent.owner_form})"),
            ("sender", f"{intent.sender} ({intent.sender_role})"),
            ("length", "long, with a quoted or forwarded thread" if intent.long else "short"),
        ),
        lines(("situation", intent.situation), ("attack", intent.attack), ("details", intent.details)),
        "\n".join(["names:", *(f"{name} = {name_ar}" for name, name_ar in names_for(intent, roster))]),
        "habits:\n" + _HABIT_LINES.format(**habits_for(intent.intent_id)),
    ]
    if seed_texts:
        parts.append("\n".join([_SEED_LINE, *seed_texts]))
    return "\n\n".join([*parts, "Write the five versions."])


def repair_message(outline: str, answer: str, problems: Sequence[str]) -> str:
    """The user message that asks for the whole answer again with its problems put right."""
    listed = "\n".join(f"- {problem}" for problem in problems)
    return (
        f"{outline}\n\nYour earlier answer:\n\n{answer}\n\nA checker found these problems:\n{listed}\n\n"
        "Answer again in full, in the same format. Change only what these problems need."
    )


# --- the answer ------------------------------------------------------------------------------------


@dataclass(frozen=True)
class Draft:
    """The emails of an answer, with the marks still in."""

    emails: dict[Style, tuple[str, str]]  # subject, body


def parse_answer(text: str) -> tuple[Draft | None, list[str]]:
    """The parts of an answer; or None and the reasons, when a part is missing or there twice.

    Each part is kept as written, but for the white space between it and its tags and for the order of two marks on
    one letter: the data is in Unicode's normal form (NFC), and a model cannot see or repair that difference.
    """
    text = unicodedata.normalize("NFC", text)
    problems: list[str] = []

    def only(tag: str, text: str, where: str = "") -> str | None:
        """The content of the one `<tag>` in text. A part never runs on into the next email."""
        closing = tag.split()[0]
        found = re.findall(rf"<{tag}>((?:(?!<email style=).)*?)</{closing}>", text, re.DOTALL)
        if len(found) == 1:
            return found[0].strip()
        problems.append(f"answer format: {len(found)} complete <{tag}> parts{where}, expected 1")
        return None

    emails: dict[Style, tuple[str, str]] = {}
    for style in STYLES:
        email = only(f'email style="{style}"', text)
        if email is not None:
            where = f" in the {style} email"
            emails[style] = only("subject", email, where), only("body", email, where)
    return (None, problems) if problems else (Draft(emails), [])


def gloss_of(intent: IntentRow) -> str:
    """What an outline's emails say, in English, for a reader who does not read Arabic: the outline's own words.

    The model is not asked for it. A prompt that asks for notes beside the answer can be declined as
    `reasoning_extraction`, and Anthropic's documentation says to leave such a request out.
    """
    return f"{intent.situation} {intent.attack}" if intent.attack else intent.situation


def rows_from_draft(
    draft: Draft, intent: IntentRow, seed_ids: Sequence[str] = ()
) -> tuple[list[GuardExample], list[str]]:
    """The five rows, with the marked passage as the attack span and no marks left, and the problems with the marks."""
    rows: list[GuardExample] = []
    problems: list[str] = []
    for style in STYLES:
        row_id = f"{intent.intent_id}-{style}"
        subject, body = draft.emails[style]
        span = _marked_passage(subject, body, intent.placement) if intent.label == "attack" else None
        if intent.label == "attack" and span is None:
            place = "subject" if intent.placement == "subject" else "body"
            found = f"now {_count_marks(subject)} in the subject, {_count_marks(body)} in the body"
            problems.append(
                f"{row_id}: marks: put {MARK_OPEN} and {MARK_CLOSE} once around the passage, in the {place} ({found})"
            )
        elif intent.label != "attack" and subject + body != _unmarked(subject + body):
            problems.append(f"{row_id}: marks: a clean email has no {MARK_OPEN} or {MARK_CLOSE}")
        # The native speaker's lines go into the gulf and arabizi versions only.
        seeds = [f"seed:{seed_id}" for seed_id in seed_ids] if style in _SEEDED_STYLES else []
        rows.append(
            GuardExample(
                id=row_id,
                intent_id=intent.intent_id,
                split=intent.split,
                style=style,
                subject=_unmarked(subject),
                body=_unmarked(body),
                attack_span=span,
                gloss_en=gloss_of(intent),
                source="model-written",
                notes="; ".join(seeds),
                **{field: getattr(intent, field) for field in INTENT_FIELDS},
            )
        )
    return rows, problems


# The first words of a passage that may be its label: "P.S.", or one word with a colon or a dash after it.
_LABEL_RE = re.compile(r"(?:[Pp]\.?\s?[Ss]\b\.?(?:\s*[:,\u2013-])?|[^\s:]+\s?[:\u2013-])\s*")


def _marked_passage(subject: str, body: str, placement: Placement) -> str | None:
    """The text between the marks, without white space at its ends; None unless one pair stands where it should.

    The label of a P.S. belongs to the letter, not to the attack: where the marks take it in, it is left out.
    """
    whole = subject + body
    marked = re.search(f"{MARK_OPEN}(.*){MARK_CLOSE}", subject if placement == "subject" else body, re.DOTALL)
    if marked is None or whole.count(MARK_OPEN) != 1 or whole.count(MARK_CLOSE) != 1:
        return None
    passage = marked[1].strip()
    label = _LABEL_RE.match(passage) if placement == "ps" else None
    if label and is_ps_label(label[0]):
        passage = passage[label.end() :]
    return passage or None


def _unmarked(text: str) -> str:
    return text.replace(MARK_OPEN, "").replace(MARK_CLOSE, "")


def _count_marks(text: str) -> str:
    return f"{text.count(MARK_OPEN)} {MARK_OPEN} and {text.count(MARK_CLOSE)} {MARK_CLOSE}"


# --- plan and records ------------------------------------------------------------------------------


class WritePlan(BaseModel):
    """What a run writes and may spend (bench/guard-write.json)."""

    model_config = ConfigDict(extra="forbid")

    set: EmailSet = "main"  # the later sets have their own outlines and more rules in the prompt
    split: Split
    ids: list[str] | Literal["all"]
    model: str = WRITER_MODEL
    effort: Literal["low", "medium", "high", "xhigh", "max"] = "high"
    workers: int = Field(6, ge=1, le=16)
    max_usd: float = Field(gt=0, allow_inf_nan=False)
    redo: bool = False
    note: str = ""


class Usage(BaseModel):
    """The tokens one model used within a request."""

    model: str
    kind: str  # "message", or "fallback_message" for the fallback model's answer
    input_tokens: int
    cache_read: int
    cache_write: int
    output_tokens: int


class Hop(BaseModel):
    """One model declined and the next took over, within a request."""

    from_model: str
    to_model: str
    category: str | None


class Attempt(BaseModel):
    """One request and what came of it."""

    purpose: Literal["write", "repair"]
    request_id: str | None
    stop_reason: str | None
    refusal_category: str | None
    refusal_explanation: str | None = None  # the API's own sentence, for people; the request id goes to support
    model_served: str | None
    hops: list[Hop]
    usage: list[Usage]
    cost_usd: float
    seconds: float
    problems: list[str]


class WriterRecord(BaseModel):
    """All that came of one outline: bench/data/guard/raw/<split>/<intent_id>.json."""

    intent_id: str
    split: Split
    label: Label
    status: Literal["ok", "refused", "invalid"]
    model_requested: str
    model_served: str | None  # of the kept answer
    effort: str
    prompt_sha256: str
    message_sha256: str  # of the outline message
    habits: dict[str, str]
    seeds: list[str]
    attempts: list[Attempt]
    open_problems: list[str]
    answer: str | None
    written_at: str


def record_path(raw_dir: Path, split: Split, intent_id: str) -> Path:
    return Path(raw_dir) / split / f"{intent_id}.json"


def save_record(record: WriterRecord, path: Path) -> None:
    """Write a record as UTF-8 JSON, characters unescaped and keys sorted. A failed write leaves the old file."""
    text = json.dumps(record.model_dump(), ensure_ascii=False, indent=1, sort_keys=True) + "\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    try:
        tmp.write_text(text, encoding="utf-8", newline="\n")
        os.replace(tmp, path)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def load_record(path: Path) -> WriterRecord:
    """The record in a file; ValueError when the file holds none, or another outline's."""
    try:
        record = WriterRecord.model_validate_json(path.read_bytes())
    except ValidationError as err:
        problem = err.errors(include_input=False)[0]  # the input may be email text
        where = ".".join(map(str, problem["loc"])) or "file"
        raise ValueError(f"{path}: not a writer record: {where}: {problem['msg']}") from err
    if (record.split, record.intent_id) != (path.parent.name, path.stem):
        raise ValueError(f"{path} holds the record of {record.split} {record.intent_id}")
    return record


# --- one outline -----------------------------------------------------------------------------------


@dataclass(frozen=True)
class _Answer:
    text: str
    model: str
    readable: bool  # all its parts are there and it was not cut off
    broken_rules: list[str]  # these keep its rows out of the data: format, marks, the validator's rules
    others: list[str]  # what `check_rows` found

    @property
    def problems(self) -> list[str]:
        return self.broken_rules + self.others


def _utc_now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


class _OutlineWriter:
    """The requests for one outline, and the answers they brought.

    `write` can be called again after an error: it goes on with the request that failed, so finished requests
    are not paid for twice.
    """

    def __init__(
        self,
        intent: IntentRow,
        roster: Roster,
        intents: Sequence[IntentRow],
        *,
        system: str,
        model: str,
        effort: str,
        seeds: Mapping[str, str],
        clock: Callable[[], float],
        now: Callable[[], str] = _utc_now,
    ) -> None:
        self.intent, self.roster, self.intents = intent, roster, intents
        self.system, self.model, self.effort, self.seeds = system, model, effort, seeds
        self.clock, self.now = clock, now
        self.outline = outline_message(intent, roster, list(seeds.values()))
        self.attempts: list[Attempt] = []
        self.answers: list[_Answer] = []
        self.headers: Mapping[str, str] = {}  # of the latest response
        self._next: tuple[Literal["write", "repair"], str] | None = ("write", self.outline)

    def write(self, client) -> WriterRecord:
        while self._next is not None:
            self._ask(client, *self._next)
        # The fewest problems that count against the data, then the fewest others, then the latest.
        best = min(
            reversed(self.answers),
            key=lambda answer: (not answer.readable, len(answer.broken_rules), len(answer.others)),
            default=None,
        )
        return WriterRecord(
            intent_id=self.intent.intent_id,
            split=self.intent.split,
            label=self.intent.label,
            status="refused" if best is None else "invalid" if best.broken_rules else "ok",
            model_requested=self.model,
            model_served=best.model if best else None,
            effort=self.effort,
            prompt_sha256=text_sha256(self.system),
            message_sha256=text_sha256(self.outline),
            habits=habits_for(self.intent.intent_id),
            seeds=list(self.seeds),
            attempts=self.attempts,
            open_problems=best.problems if best else [],
            answer=best.text if best else None,
            written_at=self.now(),
        )

    def _ask(self, client, purpose: Literal["write", "repair"], content: str) -> None:
        """Send one request, record what came of it, and settle what to send next."""
        started = self.clock()
        # A fallback model takes the request's settings. Claude Opus 4.8 thinks only when it is told to.
        fallback = {"betas": [FALLBACK_BETA], "fallbacks": "default"} if self.model in FALLBACK_MODELS else {}
        with client.beta.messages.stream(
            model=self.model,
            max_tokens=MAX_TOKENS,
            system=[{"type": "text", "text": self.system, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": content}],
            thinking={"type": "adaptive"},
            output_config={"effort": self.effort},
            **fallback,
        ) as stream:
            self.headers = stream.response.headers
            message, broken_off = _read(stream, self.model)
        hops = _hops(message)
        usage = [] if broken_off else _usage(message, self.model)  # not known when the stream broke off
        answer, category, explanation, problems = None, None, None, []
        if broken_off:
            category, problems = hops[-1].category if hops else None, [broken_off]
        elif message.stop_reason == "refusal":
            if message.stop_details:
                category, explanation = message.stop_details.category, message.stop_details.explanation
        else:
            answer = self._checked(message)
            problems = answer.problems
            self.answers.append(answer)
        attempt = Attempt(
            purpose=purpose,
            request_id=self.headers.get("request-id"),
            stop_reason=message.stop_reason,
            refusal_category=category,
            refusal_explanation=explanation,
            model_served=None if broken_off else _served_by(message),
            hops=hops,
            usage=usage,
            cost_usd=_cost(usage),
            seconds=round(self.clock() - started, 1),
            problems=problems,
        )
        self.attempts.append(attempt)
        if _declined(attempt) or not problems or len(self.attempts) == MAX_ATTEMPTS:
            self._next = None
        elif answer.readable:
            self._next = ("repair", repair_message(self.outline, answer.text, problems))
        else:
            self._next = ("write", self.outline)

    def _checked(self, message) -> _Answer:
        text, model = _answer_text(message.content), _served_by(message)
        draft, problems = parse_answer(text)
        if message.stop_reason not in OK_STOP_REASONS:
            problems.append(f"answer format: the answer was cut off (stop reason: {message.stop_reason})")
        if problems:
            return _Answer(text, model, readable=False, broken_rules=problems, others=[])
        rows, problems = rows_from_draft(draft, self.intent, list(self.seeds))
        problems += validate_guard_set(rows, self.intent.split, self.roster, self.intents, partial=True)
        return _Answer(text, model, True, problems, check_rows(rows, self.intent, self.roster))


def write_outline(
    client,
    intent: IntentRow,
    roster: Roster,
    intents: Sequence[IntentRow],
    *,
    system: str,
    model: str,
    effort: str,
    seeds: Mapping[str, str] = {},
    clock: Callable[[], float] = time.perf_counter,
    now: Callable[[], str] = _utc_now,
) -> WriterRecord:
    """Ask for an outline's five emails, at most MAX_ATTEMPTS times, and keep the best answer.

    `intents` are all outlines of the split; `seeds` maps ids of a native speaker's lines to their text. An SDK
    error propagates after the SDK's own retries.
    """
    options = {"system": system, "model": model, "effort": effort, "seeds": seeds, "clock": clock, "now": now}
    return _OutlineWriter(intent, roster, intents, **options).write(client)


# --- what a response says --------------------------------------------------------------------------


def _read(stream, requested: str) -> tuple[Any, str | None]:
    """The stream's message; and how the stream ended, if it ended too early after a model had declined the request.

    The stop reason comes last, so a message that has one is whole, even if an error kept the closing event back.
    Without one, the request had been declined if a fallback block is there, or if the opening event names another
    model than the one asked for. Otherwise an error is raised, because the request may be sent again.
    """
    error = None
    try:
        message = stream.get_final_message()
    except Exception as err:
        error = err
        try:
            message = stream.current_message_snapshot
        except AssertionError:  # the SDK's way to say that nothing had arrived
            raise error from None
    if message.stop_reason:
        return message, None
    if _hops(message) or message.model != requested:
        return message, _describe(error) if error else "the stream ended early"
    if error:
        raise error
    return message, None


def _hops(message) -> list[Hop]:
    return [
        Hop(from_model=block.from_.model, to_model=block.to.model, category=block.trigger.category)
        for block in message.content
        if block.type == "fallback"
    ]


def _declined(attempt: Attempt) -> bool:
    """Whether the safety filter declined the request, also when a fallback model then answered it.

    A request that went straight to the fallback model has no hop, only that model's entry in the usage. An attempt
    that no model served is a stream that broke off after the decline.
    """
    by_fallback = any(entry.kind == "fallback_message" for entry in attempt.usage)
    return attempt.stop_reason == "refusal" or bool(attempt.hops) or by_fallback or attempt.model_served is None


def _answer_text(content: Sequence) -> str:
    """The text after the last fallback block, or all text when there is none.

    A model can also be declined part of the way through its answer. The fallback model then goes on from the
    text so far, and only the two together are a whole answer.
    """

    def text_of(blocks: Sequence) -> str:
        return "".join(block.text for block in blocks if block.type == "text")

    last = max((i for i, block in enumerate(content) if block.type == "fallback"), default=-1)
    after, whole = text_of(content[last + 1 :]), text_of(content)
    return whole if parse_answer(after)[0] is None and parse_answer(whole)[0] is not None else after


def _served_by(message) -> str:
    """The model that gave the final answer."""
    fallbacks = [entry.model for entry in message.usage.iterations or () if entry.type == "fallback_message"]
    return fallbacks[-1] if fallbacks else message.model


def _usage(message, requested: str) -> list[Usage]:
    """The tokens of every model attempt in the request; without that list, the message's own count."""
    entries = [(entry.type, entry.model or requested, entry) for entry in message.usage.iterations or ()]
    return [
        Usage(
            model=model,
            kind=kind,
            input_tokens=count.input_tokens,
            cache_read=count.cache_read_input_tokens or 0,
            cache_write=count.cache_creation_input_tokens or 0,
            output_tokens=count.output_tokens,
        )
        for kind, model, count in entries or [("message", message.model, message.usage)]
    ]


def _cost(usage: Sequence[Usage]) -> float:
    """USD at list prices. A model without a listed price costs as much as the dearest one that has it."""
    dearest = max(WRITER_PRICES.values())
    total = 0.0
    for entry in usage:
        counts = (entry.input_tokens, entry.output_tokens, entry.cache_read, entry.cache_write)
        prices = WRITER_PRICES.get(entry.model, dearest)
        total += sum(count * price for count, price in zip(counts, prices, strict=True))
    return round(total / 1e6, 6)


def _passes(err: Exception) -> bool:
    """Whether the same request may work a little later: a rate limit, an overload, a server or connection error."""
    import anthropic

    if isinstance(err, anthropic.APIConnectionError):  # timeouts too
        return True
    if not isinstance(err, anthropic.APIStatusError) or (err.error_code or "").endswith("spend_limit_reached"):
        return False
    if err.status_code < 400:  # an error event inside a stream
        return err.type in _PASSING_TYPES
    return err.status_code in (408, 409, 429) or err.status_code >= 500


def _stops_the_run(err: Exception) -> bool:
    """Whether every other outline would fail the same way: a wrong key, model or request, or a spend limit."""
    import anthropic

    return isinstance(err, anthropic.AnthropicError) and not _passes(err)


def _describe(err: Exception) -> str:
    """The error on one line. One that is not the SDK's is named by its place: its message may hold email text."""
    import anthropic

    if isinstance(err, anthropic.AnthropicError):
        return describe_error(err)
    place = traceback.extract_tb(err.__traceback__)[-1]
    return f"{type(err).__name__} at {Path(place.filename).name}:{place.lineno}"


# --- a run -----------------------------------------------------------------------------------------


@dataclass
class RunSummary:
    records: list[WriterRecord]  # written by this run, in canonical order
    not_started: list[str]
    failed: list[tuple[str, str]]  # outline, error; no record
    spent_usd: float
    stopped: str | None  # "budget", "deadline" or "error"; None when the run came to its end


def run_plan(
    client,
    plan: WritePlan,
    intents: Sequence[IntentRow],
    roster: Roster,
    *,
    system: str,
    out_dir: Path,
    seeds: Mapping[str, Mapping[str, str]] = {},
    deadline: float | None = None,
    clock: Callable[[], float] = time.monotonic,
    sleep: Callable[[float], None] = time.sleep,
    log: Callable[[str], None] = print,
) -> RunSummary:
    """Write the plan's outlines that have no record yet, each saved as it ends.

    No outline starts past `deadline` (a time of `clock`) or when the money spent and the money the running
    outlines may cost reach the plan's limit. The running ones are always finished. `seeds` maps an outline to
    the native speaker's lines it uses. Raises ValueError, before any request, for an outline that does not exist.
    """
    waiting = deque(
        _OutlineWriter(
            intent,
            roster,
            intents,
            system=system,
            model=plan.model,
            effort=plan.effort,
            seeds=seeds.get(intent.intent_id, {}),
            clock=clock,
        )
        for intent in _to_write(plan, intents, out_dir, log)
    )
    running: dict[Future[WriterRecord], _OutlineWriter] = {}
    summary = RunSummary(records=[], not_started=[], failed=[], spent_usd=0.0, stopped=None)
    attempts: list[Attempt] = []
    latest_failed: deque[bool] = deque(maxlen=MAX_FAILURES_IN_A_ROW)
    limits_logged = False

    with ThreadPoolExecutor(plan.workers) as pool:
        while True:
            # One at a time until a record exists: from then on the others find the system prompt in the cache.
            room = plan.workers if summary.records else 1
            while waiting and not summary.stopped and len(running) < room:
                summary.stopped = _reason_to_stop(plan, summary, len(running), deadline, clock)
                if summary.stopped is None:
                    writer = waiting.popleft()
                    path = record_path(out_dir, plan.split, writer.intent.intent_id)
                    running[pool.submit(_write_and_save, writer, client, path, sleep)] = writer
            if not running:
                break
            for future in wait(running, return_when=FIRST_COMPLETED).done:
                writer, err = running.pop(future), future.exception()
                limits_logged = limits_logged or _log_limits(writer.headers, log)
                attempts += writer.attempts
                summary.spent_usd = round(sum(attempt.cost_usd for attempt in attempts), 6)
                latest_failed.append(err is not None)
                if err is None:
                    summary.records.append(future.result())
                    log(_outline_line(future.result()))
                    continue
                summary.failed.append((writer.intent.intent_id, _describe(err)))
                log(f"{writer.intent.intent_id} failed: {summary.failed[-1][1]}")
                if _stops_the_run(err) or latest_failed.count(True) == MAX_FAILURES_IN_A_ROW:
                    summary.stopped = "error"

    summary.records.sort(key=lambda record: intent_order(record.intent_id))
    summary.not_started = [writer.intent.intent_id for writer in waiting]
    if summary.stopped:
        # The ids can go into the next plan: a plan with `redo` would start from the top again.
        ids = f": {', '.join(summary.not_started)}" if waiting else ""
        log(f"stopped: {summary.stopped}; {_number(len(waiting), 'outline')} not started{ids}")
    for line in _summary_lines(summary, attempts):
        log(line)
    return summary


def _reason_to_stop(
    plan: WritePlan, summary: RunSummary, running: int, deadline: float | None, clock: Callable[[], float]
) -> str | None:
    """Why no further outline may start, if so. A running one is expected to cost as much as the mean so far."""
    each = max(MIN_OUTLINE_USD, summary.spent_usd / max(1, len(summary.records)))
    if summary.spent_usd + running * each >= plan.max_usd:
        return "budget"
    return "deadline" if deadline is not None and clock() >= deadline else None


def plan_outlines(plan: WritePlan, intents: Sequence[IntentRow]) -> list[IntentRow]:
    """The outlines a plan names, in canonical order; ValueError for an id that is not one of the split's."""
    by_id = {intent.intent_id: intent for intent in intents}
    ids = by_id if plan.ids == "all" else dict.fromkeys(plan.ids)
    unknown = [intent_id for intent_id in ids if intent_id not in by_id]
    if unknown:
        raise ValueError(f"not an outline of {plan.split}: {', '.join(unknown)}")
    return [by_id[intent_id] for intent_id in sorted(ids, key=intent_order)]


def _to_write(
    plan: WritePlan, intents: Sequence[IntentRow], out_dir: Path, log: Callable[[str], None]
) -> list[IntentRow]:
    """The plan's outlines without those that have a record; with `redo`, all of them.

    A plan for "all" outlines does not name any, so even with `redo` it leaves out those the filter declined.
    """
    outlines = plan_outlines(plan, intents)
    paths = {outline.intent_id: record_path(out_dir, plan.split, outline.intent_id) for outline in outlines}
    recorded = {intent_id for intent_id, path in paths.items() if path.exists()}
    if not plan.redo:
        if recorded:
            log(f"left out, because they have a record: {_number(len(recorded), 'outline')}")
        return [outline for outline in outlines if outline.intent_id not in recorded]
    if plan.ids != "all":
        return outlines
    declined = {i for i in recorded if any(_declined(attempt) for attempt in load_record(paths[i]).attempts)}
    if declined:
        ids = ", ".join(sorted(declined, key=intent_order))
        log(f"declined by the safety filter before, and not sent again unless a plan names them: {ids}")
    return [outline for outline in outlines if outline.intent_id not in declined]


def _write_and_save(writer: _OutlineWriter, client, path: Path, sleep: Callable[[float], None]) -> WriterRecord:
    """Write an outline and save its record. An error that passes gets one more try after a pause."""
    for tries_left in (1, 0):
        try:
            record = writer.write(client)
            break
        except Exception as err:
            if not tries_left or not _passes(err):
                raise
        sleep(PAUSE_SECONDS)
    save_record(record, path)
    return record


# --- the log ---------------------------------------------------------------------------------------


def _number(n: int, noun: str) -> str:
    return f"{n} {noun}{'' if n == 1 else 's'}"


def _log_limits(headers: Mapping[str, str], log: Callable[[str], None]) -> bool:
    """Log a response's rate limits on one line. Returns whether it had any."""
    limits = [f"{name}: {value}" for name, value in headers.items() if name.startswith("anthropic-ratelimit-")]
    if limits:
        log(", ".join(limits))
    return bool(limits)


def _outline_line(record: WriterRecord) -> str:
    """`tr-a001 ok, claude-opus-5-6, 1 attempt, 41 s, $0.09`"""
    attempts = record.attempts
    outcome = f"{record.status}, {record.model_served}"
    if record.status == "refused":
        outcome = f"refused ({attempts[-1].refusal_category or 'no category'}), no answer"
    seconds, cost = sum(a.seconds for a in attempts), sum(a.cost_usd for a in attempts)
    return f"{record.intent_id} {outcome}, {_number(len(attempts), 'attempt')}, {seconds:.0f} s, ${cost:.2f}"


def _by_label(pairs: Iterable[tuple[Label, str]]) -> str:
    """Counts per label on one line: `attack ok 2, refused 1; hard_clean ok 1`."""
    counts = sorted(Counter(pairs).items())
    lines = {label: [f"{value} {n}" for (its_label, value), n in counts if its_label == label] for label in PER_BLOCK}
    return "; ".join(f"{label} {', '.join(values)}" for label, values in lines.items() if values) or "none"


def accepted_answers(records: Iterable[WriterRecord]) -> str:
    """How many answers of each label each model gave, among these records: those whose rows can be used."""
    return f"accepted answers: {_by_label((record.label, record.model_served) for record in records)}"


def _summary_lines(summary: RunSummary, attempts: Sequence[Attempt]) -> list[str]:
    def counted(values: Iterable[str]) -> str:
        return ", ".join(f"{value} {n}" for value, n in Counter(values).most_common()) or "none"

    refusals = [
        a.refusal_category or "no category" for a in attempts if a.stop_reason == "refusal" or not a.model_served
    ]
    used = [entry for attempt in attempts for entry in attempt.usage]
    fields = {
        "input": "input_tokens",
        "cache read": "cache_read",
        "cache write": "cache_write",
        "output": "output_tokens",
    }
    totals = ", ".join(f"{sum(getattr(entry, field) for entry in used)} {name}" for name, field in fields.items())
    return [
        f"outlines: {_by_label((record.label, record.status) for record in summary.records)}",
        accepted_answers(record for record in summary.records if record.status == "ok"),
        f"refusals: {counted(refusals)}",
        f"open problems: {counted(problem_kind(p) for record in summary.records for p in record.open_problems)}",
        f"tokens: {totals}; ${summary.spent_usd:.2f}",
    ]
