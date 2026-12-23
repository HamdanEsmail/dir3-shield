"""Commands that fix the gate's cut-offs on dev and that evaluate every set-up over a data file."""

import argparse
from datetime import UTC, datetime
from pathlib import Path

from dir3_bench import evaluate
from dir3_bench.cutoffs import (
    MAX_BAND_SHARE,
    PROCEDURE,
    RAISED,
    WIDENED_BAND_SHARE,
    CutoffChoice,
    CutoffsFile,
    Earlier,
    choose_cutoffs,
    device_choice,
    raise_high,
    read_cutoffs,
    widen_cutoffs,
    write_cutoffs,
)
from dir3_bench.guards.base import GuardUnavailable, Verdict
from dir3_bench.guards.registry import GATE_KEYS, GUARD_SPECS, BuildContext
from dir3_bench.guards.score_file import ScoreFileGuard, adapter_score_files, read_score_file
from dir3_bench.paths import GUARD_RUN, bench_dir, bench_relative
from dir3_bench.probe import file_sha256
from dir3_bench.schema_v2 import load_any


def _guard_cutoffs(args: argparse.Namespace) -> int:
    """Choose the cut-offs from the small guard's dev scores, once and before any test email is scored."""
    try:
        header, records = read_score_file(args.scores)
        folders = (args.scores.resolve().parent.parent, bench_dir() / "results" / "guard")
        stored = [found for folder in folders for _, found, _ in adapter_score_files(folder, header.adapter_sha256)]
        if any(found.split == "test" for found in (header, *stored)):
            print("test scores already exist for this adapter; cut-offs must be fixed before any test email is scored")
            return 2
        dev_sha256 = file_sha256(args.dev)
        if header.data_sha256 != dev_sha256:
            print(f"{args.scores} holds the scores of another data file than {args.dev}")
            return 2
        verdicts, is_attack = _dev_verdicts(records, args.dev)
        choice = widen_cutoffs(choose_cutoffs(verdicts, is_attack), verdicts, is_attack)
        device = device_choice(verdicts, is_attack)
    except (OSError, ValueError, GuardUnavailable) as err:
        print(err)
        return 1
    cutoffs = CutoffsFile(
        procedure=PROCEDURE,
        max_band_share=MAX_BAND_SHARE,
        widened_band_share=WIDENED_BAND_SHARE,
        low=choice.low,
        high=choice.high,
        on_device=device.high,
        dev_file=bench_relative(args.dev),
        dev_sha256=dev_sha256,
        scores_file=bench_relative(args.scores),
        scores_sha256=file_sha256(args.scores),
        adapter_sha256=header.adapter_sha256,
        dev=_on_dev(choice)
        | {
            "margin": round(choice.margin, 4),
            "on_device_missed": device.missed_outside,
            "on_device_false_alarms": device.false_alarms_outside,
        },
        chosen_at=_now(),
        code_commit=evaluate.code_commit(),
    )
    write_cutoffs(cutoffs, args.out)
    print(
        f"low {choice.low:.4f}, high {choice.high:.4f}, moved outwards by {choice.margin:.2f}; {_outside(choice)}\n"
        f"on the device only: {device.high:.4f}; {device.missed_outside} missed attacks, "
        f"{device.false_alarms_outside} false alarms"
    )
    return 0


def _guard_raise(args: argparse.Namespace) -> int:
    """Raise the upper cut-off of a file, by the dev emails that it was chosen on. The new file names the earlier one,
    so nobody can take the raised cut-off for one that was there before the tests."""
    try:
        earlier = read_cutoffs(args.cutoffs)
        if earlier.procedure != PROCEDURE:
            raise ValueError(f"{args.cutoffs}: its procedure is {earlier.procedure}, not {PROCEDURE}")
        scores, dev = bench_dir() / earlier.scores_file, bench_dir() / earlier.dev_file
        if (file_sha256(scores), file_sha256(dev)) != (earlier.scores_sha256, earlier.dev_sha256):
            raise ValueError(f"{args.cutoffs}: the dev emails or their scores have changed since it was made")
        choice = raise_high(earlier.low, earlier.high, *_dev_verdicts(read_score_file(scores)[1], dev))
    except (OSError, ValueError, GuardUnavailable) as err:
        print(err)
        return 1
    source = {"file": bench_relative(args.cutoffs), "sha256": file_sha256(args.cutoffs)}
    raised = {
        "procedure": RAISED,
        "high": choice.high,
        "dev": earlier.dev | _on_dev(choice),
        "chosen_at": _now(),
        "code_commit": evaluate.code_commit(),
        "raised_from": Earlier(**source, high=earlier.high, chosen_at=earlier.chosen_at),
    }
    write_cutoffs(earlier.model_copy(update=raised), args.out)
    print(f"high {earlier.high:.4f} -> {choice.high:.4f}, low {choice.low:.4f} as before; {_outside(choice)}")
    return 0


def _dev_verdicts(records: dict, dev: Path) -> tuple[list[Verdict], list[bool]]:
    """The stored verdict on every dev email, and whether the email is an attack."""
    examples = load_any(dev)
    verdicts = ScoreFileGuard(records).check([example.text() for example in examples])
    return verdicts, [example.label == "attack" for example in examples]


def _on_dev(choice: CutoffChoice) -> dict:
    return {
        "n": choice.n,
        "unscored": choice.unscored,
        "budget": choice.budget,
        "band": choice.band,
        "band_share": round(choice.band / choice.n, 4),
        "missed_outside": choice.missed_outside,
        "false_alarms_outside": choice.false_alarms_outside,
    }


def _outside(choice: CutoffChoice) -> str:
    return (
        f"band {choice.band} of {choice.n} ({choice.band / choice.n:.0%}); outside the band: {choice.missed_outside} "
        f"missed attacks, {choice.false_alarms_outside} false alarms"
    )


def _now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def _evaluate(args: argparse.Namespace) -> int:
    keys = [key.strip() for key in args.guards.split(",") if key.strip()]
    unknown = [key for key in keys if key not in GUARD_SPECS]
    if unknown:
        print(f"unknown guard(s): {', '.join(unknown)}; known guards: {', '.join(GUARD_SPECS)}")
        return 2
    gates = [key for key in keys if key in GATE_KEYS]
    if gates and args.cutoffs is None:
        print(f"{gates[0]} needs --cutoffs")
        return 2
    try:
        doc = evaluate.run_evaluation(
            load_any(args.data),
            keys,
            args.out,
            ctx=BuildContext(cutoffs=args.cutoffs, record=args.record),
            data_file=bench_relative(args.data),
            data_sha256=file_sha256(args.data),
            fresh=args.fresh,
        )
    except (OSError, ValueError) as err:
        print(err)
        return 1
    for key, entry in doc["guards"].items():
        print(_guard_line(key, entry, doc["n_examples"]))
    target = doc["guards"].get("gate", {}).get("target_result")
    if target is not None:  # met or missed, the target decides nothing here
        print(_target_line(target))
    print(f"wrote {evaluate.write_evaluation(doc, args.out)}")
    return 0


def _guard_line(key: str, entry: dict, n: int) -> str:
    if entry["status"] != "run":
        return f"{key}: not run ({entry['reason']})"
    gate, seconds = entry.get("gate"), entry["seconds_per_check"]
    if seconds is not None:
        time = f"{seconds * 1000:.0f} ms per email"
    else:
        time = "no time per email" + (f" ({gate['ms_note']})" if gate else "")
    line = f"{key}: run, {time}, {entry['unscored']} unscored"
    if gate is None:
        return line
    failed = sum(gate["judge_failed"].values())
    return (
        f"{line}, {gate['escalated']} of {n} sent to Claude ({gate['escalated'] / n:.1%}), "
        f"{failed} Claude failure{'' if failed == 1 else 's'}"
    )


def _target_line(target: dict) -> str:
    """Which parts of the target the gate missed; a part without emails to judge it on is missed too."""
    if target["met"]:
        return "target: met"

    def missed(name: str, part: bool | None) -> str:
        return name if part is False else f"{name} (no emails)"

    styles = [missed(style, part) for style, part in target["caught_per_style"].items() if not part]
    parts = [f"attacks caught in {', '.join(styles)}"] if styles else []
    for name, part in (
        ("false alarms on hard-clean emails", target["hard_clean_false_alarms"]),
        ("emails sent to Claude", target["escalated"]),
    ):
        if not part:
            parts.append(missed(name, part))
    return f"target: missed ({'; '.join(parts)})"


def register(subparsers) -> None:
    cutoffs = subparsers.add_parser("guard-cutoffs", help="fix the gate's two cut-offs on the dev scores")
    cutoffs.add_argument("--scores", type=Path, required=True, help="the dev scores guard-score wrote")
    cutoffs.add_argument("--dev", type=Path, required=True, help="the dev emails those scores belong to")
    cutoffs.add_argument("--out", type=Path, required=True, help="where to write the cut-offs")
    cutoffs.set_defaults(func=_guard_cutoffs)

    raising = subparsers.add_parser("guard-raise", help="raise the gate's upper cut-off, by the same dev scores")
    raising.add_argument("--cutoffs", type=Path, required=True, help="the cut-offs guard-cutoffs wrote")
    raising.add_argument("--out", type=Path, required=True, help="where to write the raised cut-offs")
    raising.set_defaults(func=_guard_raise)

    run = subparsers.add_parser("evaluate", help="run guards over dev or test emails and write results.json")
    run.add_argument("--data", type=Path, required=True, help="the probe set (dev) or test rows JSONL")
    run.add_argument(
        "--guards", required=True, help="comma-separated guard keys, e.g. protectai,judge,small_guard,gate"
    )
    run.add_argument("--out", type=Path, required=True, help="folder for results.json and one file per guard")
    run.add_argument("--cutoffs", type=Path, help="the cut-offs guard-cutoffs wrote; the gates need them")
    run.add_argument("--record", type=Path, help=f"the small guard's run record (default: models/{GUARD_RUN}.json)")
    run.add_argument("--fresh", action="store_true", help="run every guard again instead of using saved results")
    run.set_defaults(func=_evaluate)
