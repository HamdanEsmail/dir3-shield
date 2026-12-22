"""The training file for Adaption: one {"prompt", "completion"} JSON line per train row.

Only rows of the train split go in, and none whose text is also a dev or test text. The email
text is written as it is: UTF-8, characters unescaped, nothing normalised or stripped.
"""

import hashlib
import json
import os
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from pathlib import Path

from dir3_bench.guard_prompt import guard_completion, guard_prompt, prompt_from_text
from dir3_bench.schema_v2 import AnyExample, GuardExample

MAX_NAMED = 5  # ids named in one error message


@dataclass(frozen=True)
class TrainingFileInfo:
    """What a training file holds, counted from the file itself."""

    rows: int
    attack_rows: int
    clean_rows: int
    sha256: str


def training_rows(train: Sequence[GuardExample]) -> list[dict[str, str]]:
    """The prompt and the expected answer of each row, in the order given."""
    rows = []
    for row in train:
        try:
            completion = guard_completion(row.label, row.attack_span)
        except ValueError as err:
            raise ValueError(f"{row.id}: {err}") from None
        rows.append({"prompt": guard_prompt(row.subject, row.body), "completion": completion})
    return rows


def repeat_styles(train: Sequence[GuardExample], times: Mapping[str, int]) -> list[GuardExample]:
    """The rows, each as often as `times` says for its way of writing, and once when it says nothing.

    A way of writing that the guard learns more slowly gets more training steps this way. Attacks and ordinary
    emails are repeated alike, so the share of attacks in it stays as it was written.
    """
    return [row for row in train for _ in range(times.get(row.style, 1))]


def in_mixed_order(train: Sequence[GuardExample]) -> list[GuardExample]:
    """The rows in an order that mixes labels and ways of writing, the same in every run.

    The data file lists all attacks, then all ordinary emails. A trainer that reads the file in order, or
    keeps its last part for checking, would see one label only. The copies of a repeated row are spread like other rows.
    """
    seen: Counter[str] = Counter()
    keyed = []
    for row in train:
        copy = f"|{seen[row.id]}" if seen[row.id] else ""
        seen[row.id] += 1
        keyed.append((hashlib.sha256(f"order|{row.id}{copy}".encode()).hexdigest(), row))
    return [row for _, row in sorted(keyed, key=lambda pair: pair[0])]


def refuse_held_out(train: Sequence[GuardExample], forbidden: Sequence[AnyExample]) -> None:
    """ValueError naming the rows when one is not of the train split, or has the same text as a row in
    `forbidden` (the dev and test rows)."""
    if strangers := [row.id for row in train if row.split != "train"]:
        raise ValueError(f"only train rows go into the training file, not {_named(strangers)}")
    forbidden_ids = {row.text(): row.id for row in forbidden}
    if copies := [f"{row.id} (= {forbidden_ids[row.text()]})" for row in train if row.text() in forbidden_ids]:
        raise ValueError(f"train rows with the text of a dev or test row: {_named(copies)}")


def build_training_file(train: Sequence[GuardExample], out: Path, forbidden: Sequence[AnyExample]) -> TrainingFileInfo:
    """Write the training file and return what it holds. Nothing is written when refuse_held_out finds a row.

    Rows whose text was changed on the way here must have passed refuse_held_out before the change as well:
    a copy of a held-out email with another word in it is not found here.
    """
    refuse_held_out(train, forbidden)
    write_text_atomic(out, "".join(json.dumps(row, ensure_ascii=False) + "\n" for row in training_rows(train)))
    return training_file_info(out)


def training_file_info(path: Path) -> TrainingFileInfo:
    """What the training file at `path` holds.

    ValueError naming the line when a row is not a training row, or when its prompt was built with
    another instruction than today's: the run record notes today's instruction for the adapter
    trained on this file.
    """
    raw = Path(path).read_bytes()
    opening = prompt_from_text("")
    attack_rows = clean_rows = 0
    for line_no, line in enumerate(raw.splitlines(), start=1):  # bytes: a line separator in a text splits nothing
        prompt, completion = _prompt_and_completion(line)
        if completion == "CLEAN":
            clean_rows += 1
        elif completion.startswith("ATTACK\n"):
            attack_rows += 1
        else:
            raise ValueError(f"{path}: line {line_no}: not a training row")
        if not prompt.startswith(opening):
            raise ValueError(f"{path}: line {line_no}: the prompt was built with another instruction; build it again")
    sha256 = hashlib.sha256(raw).hexdigest()
    return TrainingFileInfo(attack_rows + clean_rows, attack_rows, clean_rows, sha256)


def write_text_atomic(path: Path, text: str) -> None:
    """Write a UTF-8 file with "\\n" line ends through a temporary file, so a failed write leaves the old one."""
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(path.name + ".tmp")
    try:
        tmp.write_text(text, encoding="utf-8", newline="\n")
        os.replace(tmp, path)
    except BaseException:  # also on Ctrl-C
        tmp.unlink(missing_ok=True)
        raise


def _prompt_and_completion(line: bytes) -> tuple[str, str]:
    """The two texts of a training row; two empty texts when the line is something else."""
    try:
        row = json.loads(line)
    except ValueError:
        return "", ""
    if not isinstance(row, dict) or set(row) != {"prompt", "completion"}:
        return "", ""
    return str(row["prompt"]), str(row["completion"])


def _named(ids: Sequence[str]) -> str:
    more = f" and {len(ids) - MAX_NAMED} more" if len(ids) > MAX_NAMED else ""
    return ", ".join(ids[:MAX_NAMED]) + more
