"""A fake Adaption client for tests: no network. It records every call and answers the way the SDK does.

The answers have every field the SDK returned on the trial run of December 21, with invented ids.
As in the SDK, wait_for_completion asks its own `get` until the run ends.
"""

import copy
import gzip
import io
import json
import tarfile
import zipfile
from collections.abc import Callable
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

DATASET_ID = "ds-0001"
RUN_ID = "run-0001"

RECOMMENDED = {
    "training_type": "lora",
    "n_epochs": 1.0,
    "learning_rate": 5e-05,
    "batch_size": "max",
    "lora_r": 16.0,
    "lora_alpha": 32.0,
    "lora_dropout": 0.0,
    "lora_trainable_modules": "all-linear",
    "lr_scheduler_type": "cosine",
    "min_lr_ratio": 0.1,
    "scheduler_num_cycles": 0.5,
    "warmup_ratio": 0.03,
    "max_grad_norm": 1.0,
    "weight_decay": 0.0,
    "train_on_inputs": False,
}
UNSET_SETTINGS = {"dpo_beta": None, "dpo_normalize_logratios_by_length": None, "rpo_alpha": None, "simpo_gamma": None}

RUN_STARTED = {
    "id": RUN_ID,
    "dataset_id": DATASET_ID,
    "model": "Qwen/Qwen3.5-2B",
    "status": "running",
    "created_at": datetime(2026, 12, 22, 10, 0, 6, 84000, tzinfo=UTC),
    "completed_at": None,
    "iterations_completed": 0.0,
    "max_iterations": 3.0,
    "target_win_rate": 0.7,
    "best_win_rate": None,
    "training_method": "instruction",
    "alignment_dpo_fraction": None,
    "best_hyperparams": None,
    "column_mapping": None,
    "warm_start": None,
    "download_available": False,
    "error": None,
}
RUN_ENDED = RUN_STARTED | {
    "status": "succeeded",
    "completed_at": datetime(2026, 12, 22, 11, 43, 55, tzinfo=UTC),
    "iterations_completed": 2.0,
    "best_win_rate": 0.7857,
    "best_hyperparams": RECOMMENDED | UNSET_SETTINGS | {"lora_trainable_modules": "q_proj,v_proj"},
    "download_available": True,
}


def as_objects(value):
    """Nested dicts as objects with attributes, the way most SDK answers are read."""
    if isinstance(value, dict):
        return SimpleNamespace(**{key: as_objects(item) for key, item in value.items()})
    return value


class FakeBinary:
    """Stands in for the SDK's BinaryAPIResponse."""

    def __init__(self, data: bytes):
        self.data = data

    def write_to_file(self, file) -> None:
        Path(file).write_bytes(self.data)


class FakeAdaption:
    """`dataset` and `run` change fields of the final answers; `errors` maps a method to what it raises.

    `calls` holds (method, positional arguments, keyword arguments) in order; `methods()` only the names.
    """

    def __init__(
        self,
        *,
        rows: int | None = 1190,
        dataset: dict | None = None,
        run: dict | None = None,
        artifact: bytes = b"",
        errors: dict[str, Exception] | None = None,
        shape: Callable = as_objects,
    ):
        self.calls: list[tuple[str, tuple, dict]] = []
        self.errors = errors or {}
        self.shape = shape
        self.status = {
            "dataset_id": DATASET_ID,
            "status": "succeeded",
            "row_count": rows,
            "progress": None,
            "error_data": None,
        } | (dataset or {})
        self.run = RUN_ENDED | (run or {})
        self.artifact = artifact
        self.datasets = _Datasets(self)
        self.autoscientist = _Autoscientist(self)

    def methods(self) -> list[str]:
        return [method for method, _, _ in self.calls]

    def record(self, method: str, args: tuple, kwargs: dict) -> None:
        self.calls.append((method, args, copy.deepcopy(kwargs)))
        if method in self.errors:
            raise self.errors[method]


class _Datasets:
    def __init__(self, owner: FakeAdaption):
        self._owner = owner

    def upload_file(self, *args, **kwargs):
        self._owner.record("datasets.upload_file", args, kwargs)
        return self._owner.shape({"dataset_id": DATASET_ID, "status": "pending"})

    def get_status(self, *args, **kwargs):
        self._owner.record("datasets.get_status", args, kwargs)
        return self._owner.shape(self._owner.status)

    def wait_for_completion(self, *args, **kwargs):
        self._owner.record("datasets.wait_for_completion", args, kwargs)
        return self.get_status(*args)


class _Autoscientist:
    def __init__(self, owner: FakeAdaption):
        self._owner = owner

    def recommend_hyperparams(self, *args, **kwargs):
        self._owner.record("autoscientist.recommend_hyperparams", args, kwargs)
        return self._owner.shape({"model": "Qwen/Qwen3.5-2B", "hyperparams": RECOMMENDED | UNSET_SETTINGS})

    def create(self, *args, **kwargs):
        self._owner.record("autoscientist.create", args, kwargs)
        return self._owner.shape(RUN_STARTED)

    def get(self, *args, **kwargs):
        self._owner.record("autoscientist.get", args, kwargs)
        return self._owner.shape(self._owner.run)

    def wait_for_completion(self, *args, **kwargs):
        self._owner.record("autoscientist.wait_for_completion", args, kwargs)
        return self.get(*args)

    def download(self, *args, **kwargs):
        self._owner.record("autoscientist.download", args, kwargs)
        return FakeBinary(self._owner.artifact)


ADAPTER_CONFIG = {
    "base_model_name_or_path": "togethercomputer/Qwen3.5-2B",
    "exclude_modules": ["model.visual.blocks.0.attn.qkv"],
    "lora_alpha": 32,
    "peft_type": "LORA",
    "r": 16,
    "target_modules": ["q_proj", "v_proj"],
}
ADAPTER_FILES = {
    "README.md": b"adapter\n",
    "adapter_config.json": json.dumps(ADAPTER_CONFIG).encode(),
    "adapter_model.safetensors": b"the weights of the adapter",
    "chat_template.jinja": b"{{ messages }}",
    "tokenizer.json": b"{}",
    "tokenizer_config.json": b"{}",
}
ARTIFACT_KINDS = ("zstd", "gzip", "tar", "zip")


def pack(kind: str, files: dict[str, bytes], *, link: str | None = None) -> bytes:
    """The files as an artifact of one kind. Like the real one, a tar holds a "./" folder and names under it.

    `link` adds a symbolic link of that name. zstd needs the `adaption` dependency group.
    """
    buffer = io.BytesIO()
    if kind == "zip":
        with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
            for name, data in files.items():
                archive.writestr(name, data)
            if link is not None:
                info = zipfile.ZipInfo(link)
                info.external_attr = 0o120777 << 16
                archive.writestr(info, "adapter_config.json")
        return buffer.getvalue()

    with tarfile.open(fileobj=buffer, mode="w") as archive:
        folder = tarfile.TarInfo("./")
        folder.type, folder.mode = tarfile.DIRTYPE, 0o755
        archive.addfile(folder)
        for name, data in files.items():
            info = tarfile.TarInfo("./" + name)
            info.size = len(data)
            archive.addfile(info, io.BytesIO(data))
        if link is not None:
            info = tarfile.TarInfo("./" + link)
            info.type, info.linkname = tarfile.SYMTYPE, "adapter_config.json"
            archive.addfile(info)
    if kind == "gzip":
        return gzip.compress(buffer.getvalue())
    if kind == "zstd":
        import zstandard

        return zstandard.ZstdCompressor().compress(buffer.getvalue())
    return buffer.getvalue()
