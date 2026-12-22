"""Commands for the email writer: `guard-write` has Claude write a plan's outlines, `guard-rows` builds the rows.

Only `guard-write` without --status or --show calls the API. It runs in the guard-write workflow, where the key
is; everything else works from the committed records.

A plan file holds one plan or a list of them, which run one after the other. The outlines of the repair set have the
same system prompt with REPAIR_PROMPT.md after it.
"""

import argparse
import json
import os
import time
from collections import Counter
from collections.abc import Collection, Mapping, Sequence
from pathlib import Path
from typing import get_args

from pydantic import TypeAdapter, ValidationError

from dir3_bench.corrections import Correction, corrected, load_corrections, summary_line
from dir3_bench.guard_writer import (
    WritePlan,
    WriterRecord,
    accepted_answers,
    load_record,
    outline_message,
    parse_answer,
    plan_outlines,
    record_path,
    rows_from_draft,
    run_plan,
    text_sha256,
)
from dir3_bench.paths import bench_dir
from dir3_bench.repair_set import EmailSet, as_dev_example, in_repair_set, intents_path
from dir3_bench.schema import Example, load_examples
from dir3_bench.schema_v2 import (
    SPLIT_PREFIX,
    GuardExample,
    IntentRow,
    Roster,
    Split,
    intent_order,
    load_guard_examples,
    load_intents,
    load_roster,
    merge_guard_rows,
    validate_guard_set,
    write_guard_examples,
)
from dir3_bench.train_file import write_text_atomic
from dir3_bench.writer_checks import check_rows, closest_pairs

KEY_VAR = "ANTHROPIC_API_KEY"
Seeds = Mapping[str, Mapping[str, str]]  # outline id -> line id -> Arabic text


def _client():
    """The live client. The SDK reads the key from the environment."""
    import anthropic

    return anthropic.Anthropic(max_retries=5, timeout=900)


# --- files -----------------------------------------------------------------------------------------


def _guard_dir() -> Path:
    return bench_dir() / "data" / "guard"


def _load_plans(path: Path) -> list[WritePlan]:
    """The plan of a file, or its plans in order."""
    text = path.read_bytes()
    try:
        if text.lstrip().startswith(b"["):
            return TypeAdapter(list[WritePlan]).validate_json(text)
        return [WritePlan.model_validate_json(text)]
    except ValidationError as err:
        raise ValueError(f"{path}: invalid plan: {err}") from err


def _load_split(split: Split, email_set: EmailSet = "main") -> tuple[list[IntentRow], Roster]:
    guard = _guard_dir()
    outlines = intents_path(guard, split) if email_set == "repair" else guard / f"intents_{split}.jsonl"
    return load_intents(outlines), load_roster(guard / f"roster_{split}.json")


def _system_prompt(email_set: EmailSet) -> str:
    names = ("WRITER_PROMPT.md", "REPAIR_PROMPT.md") if email_set == "repair" else ("WRITER_PROMPT.md",)
    return "\n".join((_guard_dir() / name).read_bytes().decode("utf-8") for name in names)  # no newline translation


def _load_seeds() -> Seeds:
    """The native speaker's lines each outline may use: seed_use.json names them, seed_lines.jsonl holds them.

    Only train outlines may use them, because the test emails must share nothing with the training set.
    """
    guard = _guard_dir()
    path = guard / "seed_use.json"
    if not path.exists():
        return {}
    try:
        use = TypeAdapter(dict[str, list[str]]).validate_json(path.read_bytes())
    except ValidationError as err:
        raise ValueError(f"{path}: {err}") from err
    train = {intent.intent_id for intent in load_intents(guard / "intents_train.jsonl")}
    with open(guard / "seed_lines.jsonl", encoding="utf-8") as f:
        lines = {line["id"]: line for line in map(json.loads, filter(str.strip, f))}
    arabic = {line_id: line["text"] for line_id, line in lines.items() if line["script"] == "arabic"}
    problems = [f"{intent_id} is not a train outline" for intent_id in use if intent_id not in train]
    problems += [
        f"{i} is not an Arabic line of seed_lines.jsonl" for ids in use.values() for i in ids if i not in arabic
    ]
    if problems:
        raise ValueError(f"{path}: {'; '.join(problems)}")
    return {intent_id: {line_id: arabic[line_id] for line_id in ids} for intent_id, ids in use.items()}


# --- guard-write -----------------------------------------------------------------------------------


def _guard_write(args: argparse.Namespace) -> int:
    """0: every outline of the plans has a record. 3: stopped by the budget or the deadline. 1: an error.

    A plan that ends with anything but 0 is the last one that runs.
    """
    deadline = None if args.deadline_minutes is None else time.monotonic() + 60 * args.deadline_minutes
    try:
        for plan in _load_plans(args.plan):
            result = _run_one(plan, args, deadline)
            if result or args.show:
                return result
    except (OSError, ValueError) as err:
        print(err)
        return 1
    return 0


def _run_one(plan: WritePlan, args: argparse.Namespace, deadline: float | None) -> int:
    if not (plan.ids or args.show or args.status):
        print("nothing to write: the plan names no outline")
        return 0
    intents, roster = _load_split(plan.split, plan.set)
    seeds = _load_seeds()
    system = _system_prompt(plan.set)
    if args.show:
        return _show(args.show, intents, roster, system, seeds)
    if args.status:
        return _status(plan, intents, roster, system, seeds)
    if not os.environ.get(KEY_VAR):
        print(f"{KEY_VAR} is not set: the emails are written by the guard-write workflow, where the key is")
        return 1
    raw = _guard_dir() / "raw"
    summary = run_plan(_client(), plan, intents, roster, system=system, out_dir=raw, seeds=seeds, deadline=deadline)
    if summary.failed:  # so is a run that an error stopped
        return 1
    return 3 if summary.stopped else 0


def _message(intent: IntentRow, roster: Roster, seeds: Seeds) -> str:
    return outline_message(intent, roster, list(seeds.get(intent.intent_id, {}).values()))


def _show(intent_id: str, intents: Sequence[IntentRow], roster: Roster, system: str, seeds: Seeds) -> int:
    """Print what would be sent for one outline."""
    intent = next((intent for intent in intents if intent.intent_id == intent_id), None)
    if intent is None:
        raise ValueError(f"not an outline of {roster.split}: {intent_id}")
    print(f"system prompt: sha256 {text_sha256(system)}, {len(system)} characters\n")
    print(_message(intent, roster, seeds))
    return 0


def _status(plan: WritePlan, intents: Sequence[IntentRow], roster: Roster, system: str, seeds: Seeds) -> int:
    """Print how many of the plan's outlines have a record, and which records would be sent differently today."""
    outlines = plan_outlines(plan, intents)
    records: list[WriterRecord] = []
    older: list[str] = []
    for intent in outlines:
        path = record_path(_guard_dir() / "raw", plan.split, intent.intent_id)
        if path.exists():
            record = load_record(path)
            records.append(record)
            sent_now = text_sha256(system), text_sha256(_message(intent, roster, seeds))
            if (record.prompt_sha256, record.message_sha256) != sent_now:
                older.append(intent.intent_id)
    count = Counter(record.status for record in records)
    print(
        f"{plan.split}: {len(outlines)} outlines in the plan: {count['ok']} ok, {count['refused']} refused, "
        f"{count['invalid']} invalid, {len(outlines) - len(records)} missing"
    )
    which = f" ({', '.join(older)})" if older else ""
    print(f"written from an older prompt or outline: {len(older)}{which}")
    return 0


# --- guard-rows ------------------------------------------------------------------------------------


def _guard_rows(args: argparse.Namespace) -> int:
    """Rebuild a split's rows from the stored answers and the corrections by hand.

    An answer that broke a rule is used once it has corrections. Exit 1 when a row breaks a rule of the validator.
    """
    try:
        intents, roster = _load_split(args.split, args.set)
        by_hand = _load_corrections(args.split, args.set)
        used: list[WriterRecord] = []
        rows: list[GuardExample] = []
        left_out: list[str] = []
        missing: list[str] = []
        problems: list[str] = []
        open_problems: list[str] = []
        for intent in sorted(intents, key=lambda intent: intent_order(intent.intent_id)):
            path = record_path(_guard_dir() / "raw", args.split, intent.intent_id)
            if not path.exists():
                missing.append(intent.intent_id)
                continue
            record = load_record(path)
            changes = by_hand.get(intent.intent_id, []) if record.answer else []
            if record.status != "ok" and not changes:
                left_out.append(f"{intent.intent_id} ({_why_left_out(record)})")
                continue
            draft, reasons = parse_answer(record.answer or "")
            if draft is None:
                raise ValueError(f"{path}: the stored answer cannot be read: {'; '.join(reasons)}")
            its_rows, marks = rows_from_draft(corrected(draft, changes), intent, record.seeds)
            its_rows = _with_note(its_rows, {change.id for change in changes})
            used.append(record)
            rows += its_rows
            problems += marks
            open_problems += check_rows(its_rows, intent, roster)
        without = by_hand.keys() - {record.intent_id for record in used}
        if without:
            first = by_hand[min(without)][0]
            raise ValueError(f"correction of {first.id}: no answer is stored for {first.intent_id}")
        problems += validate_guard_set(rows, args.split, roster, intents, partial=True)
        args.out.parent.mkdir(parents=True, exist_ok=True)
        write_guard_examples(merge_guard_rows([], rows), args.out)
    except (OSError, ValueError) as err:
        print(err)
        return 1

    if missing:
        left_out.append(f"{len(missing)} without a record: {', '.join(missing)}")
    not_included = f"; not included: {', '.join(left_out)}" if left_out else ""
    print(f"{len(rows)} rows from {len(used)} outlines{not_included}")
    print(accepted_answers(used))
    if by_hand:
        print(summary_line([change for changes in by_hand.values() for change in changes]))
    print(f"open problems: {len(open_problems)}")
    for problem in open_problems:
        print(f"  {problem}")
    print("closest pairs in each style (share of five-word runs):")
    for style, pairs in closest_pairs(rows).items():
        print(f"  {style}: {'; '.join(f'{a} and {b} {share:.3f}' for a, b, share in pairs) or 'none'}")
    if problems:
        print(f"rules of the data broken: {len(problems)}")
        for problem in problems:
            print(f"  {problem}")
    print(f"wrote {args.out}")
    return 1 if problems else 0


def _guard_dev_file(args: argparse.Namespace) -> int:
    """One file with every email that the cut-offs are chosen on."""
    try:
        rows: list[Example] = [*load_examples(args.probe), *map(as_dev_example, load_guard_examples(args.rows))]
        lines = [json.dumps(row.model_dump(), ensure_ascii=False) + "\n" for row in rows]
        write_text_atomic(args.out, "".join(lines))
    except (OSError, ValueError) as err:
        print(err)
        return 1
    print(f"wrote {len(rows)} emails to {args.out}")
    return 0


def _load_corrections(split: Split, email_set: EmailSet) -> dict[str, list[Correction]]:
    """The corrections of a split's emails in this set, by outline, in the file's order."""
    by_outline: dict[str, list[Correction]] = {}
    for correction in load_corrections(_guard_dir() / "corrections.jsonl"):
        its_set: EmailSet = "repair" if in_repair_set(correction.intent_id) else "main"
        if correction.id.startswith(SPLIT_PREFIX[split]) and its_set == email_set:
            by_outline.setdefault(correction.intent_id, []).append(correction)
    return by_outline


def _with_note(rows: Sequence[GuardExample], corrected_ids: Collection[str]) -> list[GuardExample]:
    """The rows, with "corrected" in the notes of those that were changed by hand."""
    return [
        row.model_copy(update={"notes": "; ".join(filter(None, (row.notes, "corrected")))})
        if row.id in corrected_ids
        else row
        for row in rows
    ]


def _why_left_out(record: WriterRecord) -> str:
    if record.status == "refused":
        return f"refused, {record.attempts[-1].refusal_category or 'no category'}"
    return record.status


def register(subparsers) -> None:
    write = subparsers.add_parser(
        "guard-write", help="have Claude write the emails of a plan's outlines (needs the API key; CI only)"
    )
    write.add_argument("--plan", type=Path, required=True, help="plan JSON file, such as guard-write.json")
    write.add_argument("--deadline-minutes", type=float, help="start no outline later than this many minutes from now")
    look = write.add_mutually_exclusive_group()
    look.add_argument("--status", action="store_true", help="count the plan's records instead (no key, no call)")
    look.add_argument("--show", metavar="ID", help="print what is sent for one outline instead (no key, no call)")
    write.set_defaults(func=_guard_write)

    rows = subparsers.add_parser("guard-rows", help="build a split's rows from the stored answers and check them")
    rows.add_argument("--split", choices=get_args(Split), required=True)
    rows.add_argument("--set", choices=get_args(EmailSet), default="main", help="the main emails or the repair set")
    rows.add_argument("--out", type=Path, required=True, help="rows JSONL file to write")
    rows.set_defaults(func=_guard_rows)

    dev = subparsers.add_parser("guard-dev-file", help="put the probe set and the repair set's dev rows in one file")
    dev.add_argument("--probe", type=Path, required=True, help="the probe set")
    dev.add_argument("--rows", type=Path, required=True, help="the repair set's dev rows")
    dev.add_argument("--out", type=Path, required=True, help="the emails for the cut-offs, in the probe set's format")
    dev.set_defaults(func=_guard_dev_file)
