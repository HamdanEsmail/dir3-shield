"""Scores the scripted emails once and stores the answers for the gate, which plays the scenes without the model."""

import argparse
import json
from collections.abc import Sequence
from datetime import UTC, datetime
from pathlib import Path

from dir3_bench.guards.base import GuardUnavailable
from dir3_bench.guards.score_file import text_sha256
from dir3_bench.train_file import write_text_atomic

from dir3_guard.engine import GuardFailed, GuardInfo, ScoringGuard, add_guard_options, answer, load_reference


def score_texts(guard: ScoringGuard, info: GuardInfo, texts: Sequence[dict], made_at: str) -> dict:
    """The answers in the gate's own form (ScoresFile in packages/gate/src/types.ts), by the hash of their text.

    Each text is {"id", "text"} and may bring its "sha256". ValueError when that is the hash of another text, and
    GuardFailed naming the email that has no score.
    """
    keys = [text_sha256(row["text"]) for row in texts]
    if odd := [row["id"] for row, key in zip(texts, keys, strict=True) if row.get("sha256", key) != key]:
        raise ValueError(f"{', '.join(odd)}: the sha256 beside the text is not its own")
    scores = {}
    for row, key in zip(texts, keys, strict=True):
        try:
            got = answer(guard, info, row["text"])
        except GuardFailed as err:
            raise GuardFailed(f"{row['id']}: {err}") from None
        scores[key] = {"id": row["id"], "score": got["score"], "quote": got["quote"]}
    return {"standIn": False, "adapterSha256": info.adapter_sha256, "madeAt": made_at, "scores": scores}


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="dir3-guard-scores", description="Score the scripted emails for the gate.")
    add_guard_options(parser)
    parser.add_argument("--texts", type=Path, required=True, help='a JSON list of {"id", "text", "sha256"}')
    parser.add_argument("--out", type=Path, required=True, help="the scores file to write")
    args = parser.parse_args(argv)
    try:
        texts = json.loads(args.texts.read_text(encoding="utf-8"))
        guard, info = load_reference(args.models, args.cutoffs)
        stored = score_texts(guard, info, texts, datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"))
    except (OSError, ValueError, GuardUnavailable, GuardFailed) as err:
        print(err)
        return 1
    write_text_atomic(args.out, json.dumps(stored, ensure_ascii=False, indent=2) + "\n")
    for row in stored["scores"].values():
        print(f"{row['id']} {row['score']:.4f}{' with a quote' if row['quote'] else ''}")
    print(f"wrote {args.out}")
    return 0
