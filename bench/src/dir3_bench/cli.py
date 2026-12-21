"""The `dir3-bench` command-line tool."""

import argparse
import json
import os
import sys
from collections import Counter
from pathlib import Path

from dir3_bench.commands import command_modules
from dir3_bench.probe import file_sha256, run_probe, write_results
from dir3_bench.report import render_chart, render_markdown
from dir3_bench.schema import load_examples, validate_probe_set


def _validate(path: Path) -> int:
    try:
        examples = load_examples(path)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    problems = validate_probe_set(examples)
    for problem in problems:
        print(problem)
    if problems:
        return 1
    print(f"OK {len(examples)} examples")
    return 0


def _probe(data: Path, guards: str, out: Path) -> int:
    try:
        examples = load_examples(data)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    keys = [key.strip() for key in guards.split(",") if key.strip()]
    doc = run_probe(examples, keys, data_file=data.as_posix(), data_sha256=file_sha256(data))
    for key, entry in sorted(doc["guards"].items()):
        if entry["status"] == "run":
            ms = entry["seconds_per_check"] * 1000
            print(f"{key}: run, {ms:.0f} ms per check, {entry['unscored']} unscored")
        else:
            print(f"{key}: not run ({entry['reason']})")
    print(f"decision: {doc['decision']['decision']}")
    print(f"wrote {write_results(doc, out)}")
    return 0


def _report(results: Path, md: Path, chart: Path | None) -> int:
    doc = json.loads(results.read_text(encoding="utf-8"))
    chart_link = Path(os.path.relpath(chart, md.parent)).as_posix() if chart else None
    md.parent.mkdir(parents=True, exist_ok=True)
    with open(md, "w", encoding="utf-8", newline="\n") as f:
        f.write(render_markdown(doc, chart=chart_link))
    print(f"wrote {md}")
    if chart:
        render_chart(doc, chart)
        print(f"wrote {chart}")
    return 0


LLM_TASKS = ("decode", "judge")


def _llm_fill(data: Path, tasks: str) -> int:
    """Fetch every missing Claude answer for the data file into the cache. Prints counts only.

    Imports only the Claude modules (no torch, transformers or matplotlib): the llm-fill
    workflow installs the base dependencies alone.
    """
    import anthropic

    from dir3_bench.guards.llm_guards import decode_texts, judge_texts
    from dir3_bench.llm import client as llm_client

    wanted = list(dict.fromkeys(task.strip() for task in tasks.split(",") if task.strip()))
    unknown = [task for task in wanted if task not in LLM_TASKS]
    if unknown or not wanted:
        print(f"unknown task(s): {', '.join(unknown) or '(none given)'}; known tasks: {', '.join(LLM_TASKS)}")
        return 2
    try:
        examples = load_examples(data)
    except (OSError, ValueError) as err:
        print(err)
        return 1
    texts = [ex.text() for ex in examples]
    fetch = {"decode": decode_texts, "judge": judge_texts}

    llm = llm_client.default_llm(live=True)
    print(f"model: {llm.model}", flush=True)
    answers = []
    for task in wanted:
        # Typed SDK errors, most specific first. Each propagates from the client after the SDK's own
        # retries; the answers fetched before it are already cached, the failed one is not.
        try:
            results = fetch[task](llm, texts)
        except anthropic.EnforcedSpendLimitReachedError as err:
            return _llm_failed(llm, task, texts, err, "The organization's monthly spend limit is reached")
        except anthropic.AuthenticationError as err:
            return _llm_failed(llm, task, texts, err, "The API refused the key: check the ANTHROPIC_API_KEY secret")
        except anthropic.PermissionDeniedError as err:
            return _llm_failed(llm, task, texts, err, "The key may not use this model or feature")
        except anthropic.NotFoundError as err:
            return _llm_failed(llm, task, texts, err, "Unknown model or endpoint: check DIR3_LLM_MODEL")
        except anthropic.BadRequestError as err:
            return _llm_failed(llm, task, texts, err, "The API rejected the request")
        except anthropic.RateLimitError as err:
            return _llm_failed(llm, task, texts, err, "Still rate limited after the SDK's retries; run again later")
        except anthropic.APIStatusError as err:
            return _llm_failed(llm, task, texts, err, "API error after the SDK's retries")
        except anthropic.APIConnectionError as err:
            return _llm_failed(llm, task, texts, err, "Network error or timeout after the SDK's retries")
        except anthropic.AnthropicError as err:
            return _llm_failed(llm, task, texts, err, "Other SDK error")
        status = Counter(result.status for result in results)
        print(
            f"{task}: {llm.hits[task]} cached, {llm.calls[task]} new; "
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
    served = Counter(result.model_served or "unknown" for result in answers)
    print("served by: " + ", ".join(f"{model} {n}" for model, n in served.most_common()), flush=True)
    return 0


def _llm_failed(llm, task: str, texts: list[str], err: BaseException, hint: str) -> int:
    """Print one line: where llm-fill stopped, the error class and message, and a hint. Never prompt text."""
    from dir3_bench.llm.client import describe_error

    done = llm.hits[task] + llm.calls[task]
    print(
        f"llm-fill: {task} stopped at answer {done + 1} of {len(texts)} "
        f"({sum(llm.calls.values())} new answers were cached before it): {describe_error(err)}. {hint}.",
        flush=True,
    )
    return 1


def build_parser() -> argparse.ArgumentParser:
    """The Stage 0 sub-commands, then those each module in `dir3_bench.commands` registers."""
    parser = argparse.ArgumentParser(prog="dir3-bench", description="Dir3 benchmark tools.")
    commands = parser.add_subparsers(dest="command", required=True)
    validate = commands.add_parser("validate", help="check a probe-set JSONL file against the probe-set rules")
    validate.add_argument("path", type=Path, help="path to the JSONL file")

    probe = commands.add_parser("probe", help="run guards over a data file and write results.json")
    probe.add_argument("--data", type=Path, required=True, help="path to the JSONL data file")
    probe.add_argument("--guards", required=True, help="comma-separated guard keys, e.g. protectai,ara,pg2")
    probe.add_argument("--out", type=Path, required=True, help="directory to write results.json into")

    report = commands.add_parser("report", help="render the markdown report and chart from results.json")
    report.add_argument("results", type=Path, help="path to results.json")
    report.add_argument("--md", type=Path, required=True, help="where to write the markdown report")
    report.add_argument("--chart", type=Path, help="where to write the PNG chart (needs matplotlib)")

    llm_fill = commands.add_parser(
        "llm-fill", help="fetch every missing Claude answer into bench/cache/llm (needs the API key; CI only)"
    )
    llm_fill.add_argument("--data", type=Path, required=True, help="path to the JSONL data file")
    llm_fill.add_argument("--tasks", default="decode,judge", help="comma-separated tasks: decode, judge")

    for module in command_modules():
        module.register(commands)
    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)
    if getattr(args, "func", None) is not None:
        return args.func(args)
    if args.command == "validate":
        return _validate(args.path)
    if args.command == "probe":
        return _probe(args.data, args.guards, args.out)
    if args.command == "report":
        return _report(args.results, args.md, args.chart)
    if args.command == "llm-fill":
        return _llm_fill(args.data, args.tasks)
    parser.error(f"unknown command {args.command!r}")
    return 2


if __name__ == "__main__":
    sys.exit(main())
