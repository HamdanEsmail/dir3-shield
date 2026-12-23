"""The Adaption run behind the small guard: upload the training file, start one fine-tune, fetch the adapter.

Everything about the run is noted in one committed file, bench/models/guard_v2.json (RunRecord). Each step
takes the record and returns the updated one, or the same one when its work is already done.

A step can be run again after a stop at any point, as long as the record is kept. An uploaded file is noted
before the wait for it, and a rerun only waits. A paid run is noted before it is asked for, and a rerun looks
for it at Adaption before it asks again. Only an upload that ends before Adaption has named the dataset is done
again; the SDK names no cost for one.

The SDK is not imported here. The caller passes a client: adaption.Adaption() in the commands, a fake in the
tests. The SDK does not validate the answers it returns, so a field that looks wrong becomes None in the
record instead of an error: nothing may fail between starting a paid run and saving its id.
"""

import gzip
import importlib.metadata
import json
import math
import os
import re
import shutil
import stat
import tarfile
import zipfile
from collections.abc import Callable, Mapping
from datetime import UTC, datetime
from pathlib import Path, PurePosixPath
from typing import IO, Literal

from pydantic import BaseModel, ConfigDict, ValidationError

from dir3_bench.guard_prompt import BASE_MODEL, BASE_REVISION, LABEL_TOKEN_IDS, prompt_sha256
from dir3_bench.guards.base import redact
from dir3_bench.probe import file_sha256
from dir3_bench.train_file import TrainingFileInfo, write_text_atomic

DATA_FORMAT = "chat"  # the training rows become a user turn and an assistant turn in the model's chat template
COLUMN_MAPPING = {"prompt": "prompt", "completion": "completion"}
ADAPTER_WEIGHTS, ADAPTER_CONFIG = "adapter_model.safetensors", "adapter_config.json"

Now = Callable[[], datetime]


class DatasetInfo(BaseModel):
    """The training file as a dataset at Adaption."""

    model_config = ConfigDict(extra="forbid")

    id: str
    name: str
    status: str
    row_count: int | None
    uploaded_at: str


class RunInfo(BaseModel):
    """The fine-tune run, as Adaption last described it."""

    model_config = ConfigDict(extra="forbid")

    id: str
    status: str
    iterations_completed: float | None
    max_iterations: float | None
    target_win_rate: float | None
    best_win_rate: float | None
    best_hyperparams: dict | None
    download_available: bool
    error: str | None
    data_format: str
    idempotency_key: str
    created_at: str
    finished_at: str | None


class UnfinishedStart(BaseModel):
    """A run that was asked for and is not noted yet: the answer is still to come, or never came."""

    model_config = ConfigDict(extra="forbid")

    idempotency_key: str
    earlier_runs: list[str]  # ids of the dataset's runs before it; a run that is not among them came after


class AdapterInfo(BaseModel):
    """The adapter that came back. The hashes are of the files exactly as downloaded."""

    model_config = ConfigDict(extra="forbid")

    artifact_sha256: str
    artifact_bytes: int
    adapter_sha256: str  # of adapter_model.safetensors; scores and cut-offs name the adapter by it
    files: list[str]
    adapter_config: dict
    tokenizer_source: Literal["adapter", "base"]
    downloaded_at: str


class RunRecord(BaseModel):
    """What bench/models/guard_v2.json holds."""

    model_config = ConfigDict(extra="forbid")

    base_model: str = BASE_MODEL
    base_revision: str = BASE_REVISION
    prompt_sha256: str
    label_token_ids: tuple[int, int] = LABEL_TOKEN_IDS
    train_file_sha256: str | None = None
    train_rows: int | None = None
    dataset: DatasetInfo | None = None
    recommended: dict | None = None  # the settings Adaption recommended for this dataset
    hyperparams: dict | None = None  # the settings that were sent
    unfinished_start: UnfinishedStart | None = None
    run: RunInfo | None = None
    adapter: AdapterInfo | None = None
    credits_spent: str = "unknown"  # not in the SDK; read from the dashboard by hand
    sdk: dict = {}
    notes: list[str] = []


def load_record(path: Path) -> RunRecord:
    """The record in a file; ValueError in one line when the file holds something else."""
    try:
        return RunRecord.model_validate_json(Path(path).read_bytes())
    except ValidationError as err:
        problem = err.errors()[0]
        where = ".".join(map(str, problem["loc"])) or "file"
        raise ValueError(f"{path}: not a run record: {where}: {problem['msg']}") from err


def save_record(record: RunRecord, path: Path) -> None:
    """Write a record as UTF-8 JSON, characters unescaped and keys sorted. A failed write leaves the old file."""
    text = json.dumps(record.model_dump(mode="json"), ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False)
    write_text_atomic(path, text + "\n")


def idempotency_key(train_file_sha256: str) -> str:
    """The key that makes Adaption return the run in progress instead of starting another one.

    It matches no run that has ended: the same request then starts a new run.
    """
    return "dir3-guard-v1-" + train_file_sha256[:16]


def cut_signatures(text: str) -> str:
    """The text with the query of every web address cut off: in a signed address it holds the signature."""
    return re.sub(r"(https?://[^\s?]+)\?[^\s'\"]*", r"\1", text)


# --- upload --------------------------------------------------------------------------------------


def upload(
    client,
    record: RunRecord,
    train_file: Path,
    info: TrainingFileInfo,
    name: str,
    now: Now,
    save: Callable[[RunRecord], None],
) -> RunRecord:
    """Upload the training file as a dataset and wait until Adaption has read all of it.

    The record is saved with the dataset as pending before the wait, so that a rerun only waits. The same record
    comes back when it already holds this file's dataset. ValueError when it holds another file's, when the
    dataset does not succeed, or when Adaption counted other rows than the file has; the dataset then stays
    pending in the record.
    """
    if record.dataset is None:
        record = _send_file(client, record, train_file, info, name, now)
        save(record)
    elif record.train_file_sha256 != info.sha256:
        raise ValueError(
            f"the record holds dataset {record.dataset.id} of another training file "
            f"({str(record.train_file_sha256)[:12]}, not {info.sha256[:12]}); use a new record for a new file"
        )
    elif record.dataset.status == "succeeded":
        return record

    dataset_id = record.dataset.id
    ended = _fields(client.datasets.wait_for_completion(dataset_id))
    status, row_count = ended["status"], ended.get("row_count")
    again = 'to upload the file again, set "dataset" to null in the record'
    if status != "succeeded":
        reason = _fields(ended.get("error_data")).get("message") or "Adaption gave no reason"
        raise ValueError(f"dataset {dataset_id} is {status}: {reason}; {again}")
    if row_count != info.rows:
        raise ValueError(
            f"dataset {dataset_id} has {row_count} rows at Adaption, but the training file has {info.rows}; {again}"
        )
    dataset = record.dataset.model_copy(update={"status": status, "row_count": row_count})
    return record.model_copy(update={"dataset": dataset})


def _send_file(client, record: RunRecord, train_file: Path, info: TrainingFileInfo, name: str, now: Now) -> RunRecord:
    """Upload the file; the record with its dataset, which is pending until Adaption has read all of it."""
    sdk = _sdk_surface(client)
    created = _fields(
        client.datasets.upload_file(str(train_file), name=name, processing_mode="raw", column_mapping=COLUMN_MAPPING)
    )
    dataset = DatasetInfo(
        id=created["dataset_id"], name=name, status="pending", row_count=None, uploaded_at=_stamp(now())
    )
    return record.model_copy(
        update={
            "prompt_sha256": prompt_sha256(),  # training_file_info made sure that the file was built with this prompt
            "train_file_sha256": info.sha256,
            "train_rows": info.rows,
            "dataset": dataset,
            "sdk": sdk,
        }
    )


def _sdk_surface(client) -> dict:
    """The SDK's version and the public names of the two parts used here."""
    try:
        version = importlib.metadata.version("adaption")
    except importlib.metadata.PackageNotFoundError:
        version = None
    parts = {"datasets": client.datasets, "autoscientist": client.autoscientist}
    names = {part: sorted(name for name in dir(value) if not name.startswith("_")) for part, value in parts.items()}
    return {"version": version} | names


# --- the run -------------------------------------------------------------------------------------


def start_run(
    client,
    record: RunRecord,
    *,
    max_iterations: int,
    now: Now,
    save: Callable[[RunRecord], None],
    epochs: float | None = None,
    learning_rate: float | None = None,
) -> RunRecord:
    """Start the fine-tune with the settings Adaption recommends, and save the record before and after the call.

    `epochs` and `learning_rate` replace only the recommended n_epochs and learning_rate. Look at both before a run:
    for 2,079 rows Adaption recommended a fifth of the learning rate that it had recommended for 1,666.

    The same record comes back when it already holds a run: each run costs credits. To start another one after a run
    has failed, `run` is set to null in the record by hand.

    The answer to `create` can get lost although the run was started, and the idempotency key helps only until that
    run has ended. So the start is saved before the call, with its settings. When the record holds a start without a
    run, the run is looked up at Adaption and noted with the settings saved then, whatever is asked for now.
    """
    if record.run is not None:
        return record
    if record.dataset is None or record.train_file_sha256 is None:
        raise ValueError("no dataset in the record; run adaption-upload before this")
    dataset_id = record.dataset.id
    if record.dataset.status != "succeeded":
        raise ValueError(
            f"dataset {dataset_id} is not ready (status {record.dataset.status}); run adaption-upload before this"
        )

    runs = []
    if record.hyperparams is not None:  # settings were sent before, so Adaption may have runs of this dataset
        runs = [_fields(run) for run in client.autoscientist.list(dataset_id=dataset_id)]
    if record.unfinished_start is not None and (run := _run_of_start(record.unfinished_start, runs, now)):
        record = record.model_copy(update={"run": run, "unfinished_start": None})
        save(record)
        return record

    answer = _fields(client.autoscientist.recommend_hyperparams(dataset_id=dataset_id, model=BASE_MODEL))
    recommended = {key: value for key, value in _fields(answer["hyperparams"]).items() if value is not None}
    own = {"n_epochs": epochs, "learning_rate": learning_rate}
    hyperparams = recommended | {key: float(value) for key, value in own.items() if value is not None}
    key = idempotency_key(record.train_file_sha256)
    start = UnfinishedStart(idempotency_key=key, earlier_runs=[run["id"] for run in runs])
    record = record.model_copy(
        update={"recommended": recommended, "hyperparams": hyperparams, "unfinished_start": start}
    )
    save(record)
    created = client.autoscientist.create(
        dataset_id=dataset_id,
        model=BASE_MODEL,
        data_format=DATA_FORMAT,
        max_iterations=max_iterations,
        hyperparams=hyperparams,
        idempotency_key=key,
    )
    run = _run_info(_fields(created), data_format=DATA_FORMAT, key=key, now=now)
    record = record.model_copy(update={"run": run, "unfinished_start": None})
    save(record)
    return record


def _run_of_start(start: UnfinishedStart, runs: list[dict], now: Now) -> RunInfo | None:
    """The run that came of a start without an answer: the oldest one that Adaption did not have before it."""
    later = [run for run in runs if run["id"] not in start.earlier_runs]
    infos = [_run_info(run, data_format=DATA_FORMAT, key=start.idempotency_key, now=now) for run in later]
    return min(infos, key=lambda run: run.created_at, default=None)


def wait_run(client, record: RunRecord, now: Now) -> RunRecord:
    """Wait until the run has ended and return the record with its final state.

    A failed run is not an error here: the record then holds its status and the reason.
    """
    started = _started_run(record)
    ended = _fields(client.autoscientist.wait_for_completion(started.id))
    run = _run_info(ended, data_format=started.data_format, key=started.idempotency_key, now=now, ended=True)
    return record.model_copy(update={"run": run})


def _started_run(record: RunRecord) -> RunInfo:
    if record.run is None:
        raise ValueError("no run in the record; run adaption-train before this")
    return record.run


def _run_info(fields: dict, *, data_format: str, key: str, now: Now, ended: bool = False) -> RunInfo:
    error = fields.get("error")
    return RunInfo(
        id=str(fields["id"]),
        status=str(fields.get("status") or "unknown"),
        iterations_completed=_number(fields.get("iterations_completed")),
        max_iterations=_number(fields.get("max_iterations")),
        target_win_rate=_number(fields.get("target_win_rate")),
        best_win_rate=_number(fields.get("best_win_rate")),
        best_hyperparams=_fields(fields.get("best_hyperparams")) or None,
        download_available=fields.get("download_available") is True,
        error=cut_signatures(redact(str(error))) if error else None,
        data_format=data_format,
        idempotency_key=key,
        created_at=_server_time(fields.get("created_at"), now),
        finished_at=_server_time(fields.get("completed_at"), now) if ended else None,
    )


# --- the adapter ---------------------------------------------------------------------------------


def download(client, record: RunRecord, out_dir: Path, now: Now) -> RunRecord:
    """Fetch the run's artifact into out_dir/artifact.bin and unpack it into out_dir/adapter.

    An older adapter there is replaced only when the new one is complete. ValueError when the run has no
    artifact, or when the artifact is of an unknown format, holds anything but regular files inside its
    folder, or holds no adapter.
    """
    run = _started_run(record)
    if not run.download_available:
        raise ValueError(f"run {run.id} has no adapter to download (status {run.status}); adaption-wait refreshes this")
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    artifact = out_dir / "artifact.bin"
    client.autoscientist.download(run.id).write_to_file(artifact)
    adapter_dir = out_dir / "adapter"
    files = _unpack(artifact, adapter_dir)
    adapter = AdapterInfo(
        artifact_sha256=file_sha256(artifact),
        artifact_bytes=artifact.stat().st_size,
        adapter_sha256=file_sha256(adapter_dir / ADAPTER_WEIGHTS),
        files=files,
        adapter_config=json.loads((adapter_dir / ADAPTER_CONFIG).read_bytes()),
        tokenizer_source="adapter" if "tokenizer.json" in files else "base",
        downloaded_at=_stamp(now()),
    )
    return record.model_copy(update={"adapter": adapter})


def _unpack(artifact: Path, folder: Path) -> list[str]:
    """Unpack the artifact's files into `folder`, replacing it as a whole; the files' names, sorted."""
    tmp = folder.with_name(folder.name + ".tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    tmp.mkdir()
    try:
        files = sorted(_extract(artifact, tmp))
        for needed in (ADAPTER_WEIGHTS, ADAPTER_CONFIG):
            if needed not in files:
                raise ValueError(f"the artifact has no {needed} at its top; it holds {', '.join(files)}")
        shutil.rmtree(folder, ignore_errors=True)
        os.replace(tmp, folder)
    except BaseException:  # also on Ctrl-C
        shutil.rmtree(tmp, ignore_errors=True)
        raise
    return files


def _extract(artifact: Path, folder: Path) -> list[str]:
    """Extract the artifact into `folder`; its opening bytes tell the format. The names of its files.

    Adaption serves a Zstandard-compressed tar under the name .tgz (checked December 21).
    """
    with open(artifact, "rb") as f:
        head = f.read(512)
    if head.startswith(b"PK\x03\x04"):
        return _extract_zip(artifact, folder)
    if head.startswith(b"\x28\xb5\x2f\xfd"):
        import zstandard  # in the `adaption` dependency group

        with open(artifact, "rb") as f:
            return _extract_tar(zstandard.ZstdDecompressor().stream_reader(f, read_across_frames=True), folder)
    if head.startswith(b"\x1f\x8b"):
        with gzip.open(artifact) as f:
            return _extract_tar(f, folder)
    if head[257:262] == b"ustar":
        with open(artifact, "rb") as f:
            return _extract_tar(f, folder)
    raise ValueError(f"unknown artifact format: the file opens with the bytes {head[:8].hex(' ')}")


def _extract_tar(stream: IO[bytes], folder: Path) -> list[str]:
    names = []
    with tarfile.open(fileobj=stream, mode="r|") as archive:
        for member in archive:
            if not member.isdir():
                names.append(_inside(member.name, regular=member.isreg()))
                archive.extract(member, folder, filter="data")
    return names


def _extract_zip(artifact: Path, folder: Path) -> list[str]:
    names = []
    with zipfile.ZipFile(artifact) as archive:
        for info in archive.infolist():
            if not info.is_dir():
                names.append(_inside(info.filename, regular=not stat.S_ISLNK(info.external_attr >> 16)))
                archive.extract(info, folder)
    return names


def _inside(name: str, *, regular: bool) -> str:
    """The member's path relative to the folder; ValueError unless it is a regular file inside it.

    zipfile would drop a ".." from a name without a word, and tarfile a leading "/".
    """
    path = PurePosixPath(name)
    if not regular:
        raise ValueError(f"artifact member {name!r} is not a regular file")
    if path.is_absolute() or ".." in path.parts:
        raise ValueError(f"artifact member {name!r} lies outside the adapter folder")
    return path.as_posix()


# --- reading the SDK's answers -------------------------------------------------------------------


def _fields(answer) -> dict:
    """The fields of an answer or of a part of it, given as a mapping, an SDK model or another object.

    Empty for None and for a value without fields.
    """
    if isinstance(answer, Mapping):
        return dict(answer)
    if isinstance(answer, BaseModel):
        return answer.model_dump(warnings=False)
    return dict(getattr(answer, "__dict__", {}))


def _number(value) -> float | None:
    """The value as a float; None for anything but a finite number."""
    is_number = isinstance(value, (int, float)) and not isinstance(value, bool)
    return float(value) if is_number and math.isfinite(value) else None


def _server_time(value, now: Now) -> str:
    """The server's time, or the time now when it gave none that can be read."""
    try:
        moment = datetime.fromisoformat(value) if isinstance(value, str) else value
        return _stamp(moment)
    except (AttributeError, ValueError):
        return _stamp(now())


def _stamp(moment: datetime) -> str:
    return moment.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
