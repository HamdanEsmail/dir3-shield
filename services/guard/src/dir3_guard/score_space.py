"""Has a running Space score the dev emails, for compare.py.

They go there in as few calls as the Space allows. One by one they would use up the day's minutes on the graphics card,
because most of a single check is spent on moving the model there.
"""

import argparse
import json
import os
from collections.abc import Callable, Sequence
from datetime import UTC, datetime
from pathlib import Path
from urllib.error import URLError
from urllib.request import Request, urlopen

from dir3_bench.guards.score_file import ScoreRecord, append_score, read_score_file, text_sha256
from dir3_bench.paths import bench_dir
from dir3_bench.probe import file_sha256
from dir3_bench.schema_v2 import load_any

TIMEOUT = 180  # seconds; the Space may have to wait for a card
TEXTS_IN_A_CALL = 150  # space/app.py takes no more


def ask_space(url: str, token: str, texts: Sequence[str]) -> list[dict]:
    """The Space's answers in the order of the texts. OSError when it cannot be reached, ValueError without answers."""
    headers = {"Authorization": f"Bearer {token}", "Content-Type": "application/json"}
    call = f"{url.rstrip('/')}/gradio_api/call/scores"
    with urlopen(Request(call, json.dumps({"data": [list(texts)]}).encode(), headers), timeout=TIMEOUT) as started:
        event = json.load(started)["event_id"]
    with urlopen(Request(f"{call}/{event}", headers=headers), timeout=TIMEOUT) as events:
        lines = events.read().decode("utf-8").splitlines()
    if "event: complete" not in lines:
        raise ValueError(f"the Space gave no scores: {' '.join(lines)[:300]}")
    [answers] = json.loads(lines[lines.index("event: complete") + 1].removeprefix("data: "))
    return answers


def score_space(reference: Path, out: Path, ask: Callable[[Sequence[str]], list[dict]]) -> int:
    """Write the Space's scores of the emails that `reference` holds and give their number.

    ValueError when the emails have changed since, or when the Space runs another adapter.
    """
    header, _ = read_score_file(reference)
    data = bench_dir() / header.data_file
    if header.split != "dev" or file_sha256(data) != header.data_sha256:
        raise ValueError(f"{reference}: not the scores of the dev emails as they are now")
    if out.exists():
        raise ValueError(f"{out} is there already")
    rows = load_any(data)
    texts = [row.text() for row in rows]
    answers = [
        answer
        for start in range(0, len(texts), TEXTS_IN_A_CALL)
        for answer in ask(texts[start : start + TEXTS_IN_A_CALL])
    ]
    if len(answers) != len(rows) or {answer["adapter_sha256"] for answer in answers} != {header.adapter_sha256}:
        raise ValueError("the Space left emails out or runs another adapter")
    header = header.model_copy(update={"started_at": datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")})
    for row, answer in zip(rows, answers, strict=True):
        kept = {name: answer[name] for name in ("score", "detail", "quote", "windows", "score_ms", "quote_ms")}
        append_score(out, header, ScoreRecord(id=row.id, text_sha256=text_sha256(row.text()), status="ok", **kept))
    return len(rows)


def main(argv: Sequence[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="dir3-guard-space-scores",
        description="Have the Space score the dev emails. The token is read from GUARD_TOKEN, else from HF_TOKEN.",
    )
    parser.add_argument("--space", required=True, help="the Space's address, https://….hf.space")
    parser.add_argument("--reference", type=Path, required=True, help="the reference's scores of the dev emails")
    parser.add_argument("--out", type=Path, required=True, help="the scores file to write")
    args = parser.parse_args(argv)
    token = os.environ.get("GUARD_TOKEN") or os.environ.get("HF_TOKEN", "")
    try:
        n = score_space(args.reference, args.out, lambda texts: ask_space(args.space, token, texts))
    except (OSError, ValueError, KeyError, URLError) as err:
        print(f"{type(err).__name__}: {err}")
        return 1
    print(f"wrote {n} scores to {args.out}")
    return 0
