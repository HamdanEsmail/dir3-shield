"""`dir3-bench llm-fill`: fetch every Claude answer that is not in the cache yet, or count what is there.

The llm-fill workflow runs it on the plan in bench/llm-fill.json; the API key exists only there. `--status` reads
the cache alone and needs no key. Either way the output is counts, not email text; only the message about a
malformed data file can quote a value from it.
"""

import argparse
import os
import time
from collections import Counter
from collections.abc import Sequence
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from dir3_bench.guards.llm_guards import ANSWER_STATUSES, LLM_TASKS, UNKNOWN_MODEL
from dir3_bench.llm.client import CachedLLM, LLMResult, default_llm, describe_error
from dir3_bench.paths import bench_dir
from dir3_bench.schema_v2 import load_any

KEY_VAR = "ANTHROPIC_API_KEY"
EXIT_DEADLINE = 3  # as for guard-write: nothing failed, and started again it goes on
_clock = time.monotonic  # what the deadline is measured with


class FillPlan(BaseModel):
    """The answers to fetch: each task's, for every email of the data files."""

    model_config = ConfigDict(extra="forbid")

    data: list[str] = Field(min_length=1)  # paths relative to bench/
    tasks: list[Literal["decode", "judge"]] = Field(min_length=1)
    refetch_invalid: bool = False  # ask again for the answers that are invalid


def _load_plan(path: Path) -> FillPlan:
    try:
        return FillPlan.model_validate_json(path.read_bytes())
    except ValidationError as err:
        problem = err.errors()[0]
        where = ".".join(map(str, problem["loc"])) or "file"
        raise ValueError(f"{path}: invalid plan: {where}: {problem['msg']}") from err


def _llm_fill(args: argparse.Namespace) -> int:
    """0: every answer is there. 1: an error, or an answer is missing (--status). 2: a wrong option. 3: the deadline."""
    deadline = None if args.deadline_minutes is None else _clock() + 60 * args.deadline_minutes
    if args.plan and args.tasks is not None:
        print("--tasks goes with --data; a plan names its own tasks")
        return 2
    asked = list(LLM_TASKS) if args.tasks is None else [task.strip() for task in args.tasks.split(",") if task.strip()]
    unknown = [task for task in asked if task not in LLM_TASKS]
    if unknown or not asked:
        print(f"unknown task(s): {', '.join(unknown) or '(none given)'}; known tasks: {', '.join(LLM_TASKS)}")
        return 2
    paths, refetch_invalid = args.data, args.refetch_invalid
    try:
        if args.plan:
            plan = _load_plan(args.plan)
            asked, paths = plan.tasks, [bench_dir() / path for path in plan.data]
            refetch_invalid = refetch_invalid or plan.refetch_invalid
        texts = [row.text() for path in paths for row in load_any(path)]
        llm = default_llm(live=not args.status, refetch_invalid=refetch_invalid)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    tasks = [task for task in LLM_TASKS if task in asked]
    return _status(llm, tasks, texts) if args.status else _fill(llm, tasks, texts, deadline)


def _stored(llm: CachedLLM, task: str, text: str) -> str:
    system, schema = LLM_TASKS[task]
    return llm.status(task, system, text, schema)


def _status(llm: CachedLLM, tasks: Sequence[str], texts: Sequence[str]) -> int:
    """Print how many answers of each task are stored, by their status."""
    missing = 0
    for task in tasks:
        count = Counter(_stored(llm, task, text) for text in texts)
        print(f"{task}: " + ", ".join(f"{count[status]} {status}" for status in (*ANSWER_STATUSES, "missing")))
        missing += count["missing"]
    return 1 if missing else 0


def _fill(llm: CachedLLM, tasks: Sequence[str], texts: Sequence[str], deadline: float | None) -> int:
    """Read or fetch each answer. An answer is cached as it arrives, so a run that stops loses none."""
    import anthropic

    print(f"model: {llm.model}", flush=True)
    to_fetch = {"missing", "invalid"} if llm.refetch_invalid else {"missing"}
    waiting = {(task, text) for task in tasks for text in texts if _stored(llm, task, text) in to_fetch}
    if waiting and not os.environ.get(KEY_VAR):
        print(f"{KEY_VAR} is not set: the answers are fetched by the llm-fill workflow, where the key is")
        return 1
    answers: list[LLMResult] = []
    for task in tasks:
        system, schema = LLM_TASKS[task]
        results: list[LLMResult] = []
        for text in texts:
            if (task, text) in waiting and deadline is not None and _clock() >= deadline:
                left = "1 answer" if len(waiting) == 1 else f"{len(waiting)} answers"
                print(f"deadline reached: {left} still missing; start the workflow again")
                return EXIT_DEADLINE
            try:
                results.append(llm.complete(task, system, text, schema))
            except anthropic.AnthropicError as err:  # after the SDK's own retries
                print(
                    f"llm-fill: {task} stopped at answer {len(results) + 1} of {len(texts)} "
                    f"({llm.calls.total()} new answers were cached before it): {describe_error(err)}. {_hint(err)}."
                )
                return 1
            waiting.discard((task, text))
        status = Counter(result.status for result in results)
        again = f" ({llm.refetched[task]} fetched again)" if llm.refetched[task] else ""
        print(
            f"{task}: {llm.hits[task]} cached, {llm.calls[task]} new{again}; "
            f"{status['ok']} ok, {status['refused']} refused, {status['invalid']} invalid",
            flush=True,
        )
        answers += results
    all_in = sum(result.input_tokens for result in answers)
    all_out = sum(result.output_tokens for result in answers)
    print(
        f"tokens, new answers: {llm.tokens['input']} input, {llm.tokens['output']} output; "
        f"all answers: {all_in} input, {all_out} output"
    )
    served = Counter(result.model_served or UNKNOWN_MODEL for result in answers)
    print("served by: " + ", ".join(f"{model} {n}" for model, n in served.most_common()))
    return 0


def _hint(err: Exception) -> str:
    """What an SDK error means here. The classes are ordered from the closest to the widest."""
    import anthropic

    hints = (
        (anthropic.EnforcedSpendLimitReachedError, "The organization's monthly spend limit is reached"),
        (anthropic.AuthenticationError, "The API refused the key: check the ANTHROPIC_API_KEY secret"),
        (anthropic.PermissionDeniedError, "The key may not use this model or feature"),
        (anthropic.NotFoundError, "Unknown model or endpoint: check DIR3_LLM_MODEL"),
        (anthropic.BadRequestError, "The API rejected the request"),
        (anthropic.RateLimitError, "Still rate limited after the SDK's retries; run again later"),
        (anthropic.APIStatusError, "API error after the SDK's retries"),
        (anthropic.APIConnectionError, "Network error or timeout after the SDK's retries"),
    )
    return next((hint for kind, hint in hints if isinstance(err, kind)), "Other SDK error")


def register(subparsers) -> None:
    fill = subparsers.add_parser(
        "llm-fill", help="fetch every missing Claude answer into bench/cache/llm (needs the API key; CI only)"
    )
    source = fill.add_mutually_exclusive_group(required=True)
    source.add_argument("--plan", type=Path, help="plan JSON file, such as llm-fill.json")
    source.add_argument("--data", type=Path, action="append", help="JSONL data file; may be given more than once")
    fill.add_argument("--tasks", help="with --data: comma-separated tasks (default: decode,judge)")
    fill.add_argument("--refetch-invalid", action="store_true", help="ask again for the answers that are invalid")
    fill.add_argument("--deadline-minutes", type=float, help="start no call later than this many minutes from now")
    fill.add_argument(
        "--status",
        action="store_true",
        help="count the stored answers instead (no key, no call); 1 when any is missing",
    )
    fill.set_defaults(func=_llm_fill)
