"""The Adaption run: one upload, one paid run, one adapter, all noted in one record. The SDK is a fake here."""

import hashlib
import inspect
import json
from datetime import UTC, datetime
from pathlib import Path

import pytest
from adaption_fakes import (
    ADAPTER_CONFIG,
    ADAPTER_FILES,
    ARTIFACT_KINDS,
    DATASET_ID,
    RECOMMENDED,
    RUN_ID,
    FakeAdaption,
    as_objects,
    pack,
)
from guard_fixtures import make_split

from dir3_bench import cli
from dir3_bench.adaption_run import (
    DatasetInfo,
    RunRecord,
    download,
    idempotency_key,
    load_record,
    save_record,
    start_run,
    upload,
    wait_run,
)
from dir3_bench.commands import small_guard as commands
from dir3_bench.guard_prompt import prompt_sha256
from dir3_bench.train_file import TrainingFileInfo, build_training_file

SHA = "0123456789abcdef" * 4
INFO = TrainingFileInfo(rows=1190, attack_rows=590, clean_rows=600, sha256=SHA)
SECRET = "adp-secret-value-91357"


def now() -> datetime:
    return datetime(2026, 12, 22, 9, 30, tzinfo=UTC)


def new_record(**fields) -> RunRecord:
    return RunRecord(prompt_sha256=prompt_sha256(), **fields)


def uploaded_record(**fields) -> RunRecord:
    dataset = DatasetInfo(
        id=DATASET_ID, name="dir3-guard-v1", status="succeeded", row_count=1190, uploaded_at="2026-12-22T09:30:00Z"
    )
    return new_record(train_file_sha256=SHA, train_rows=1190, dataset=dataset, **fields)


def started_record(client: FakeAdaption, **options) -> RunRecord:
    return start_run(client, uploaded_record(), max_iterations=3, now=now, save=lambda record: None, **options)


def finished_record(client: FakeAdaption) -> RunRecord:
    record = wait_run(client, started_record(client), now)
    client.calls.clear()
    return record


# --- the record ----------------------------------------------------------------------------------


def test_record_is_saved_readable_sorted_and_whole(tmp_path):
    path = tmp_path / "models" / "guard_v1.json"
    record = uploaded_record(notes=["اختبار"], credits_spent="unknown")
    save_record(record, path)
    text = path.read_text(encoding="utf-8")
    assert load_record(path) == record
    assert text == json.dumps(json.loads(text), indent=2, sort_keys=True, ensure_ascii=False) + "\n"
    assert "اختبار" in text
    assert [p.name for p in path.parent.iterdir()] == ["guard_v1.json"]


def test_a_file_that_is_no_run_record_is_refused_in_one_line(tmp_path):
    path = tmp_path / "guard_v1.json"
    path.write_text(json.dumps({"prompt_sha256": "x", "adapters": 1}), encoding="utf-8")
    with pytest.raises(ValueError, match="not a run record: adapters") as err:
        load_record(path)
    assert "\n" not in str(err.value)


# --- upload --------------------------------------------------------------------------------------


def test_upload_calls_the_sdk_with_raw_mode_and_the_column_mapping(tmp_path):
    client, train_file = FakeAdaption(), tmp_path / "guard_v1_train.jsonl"
    record = upload(client, new_record(), train_file, INFO, "dir3-guard-v1", now)
    assert client.calls[0] == (
        "datasets.upload_file",
        (str(train_file),),
        {
            "name": "dir3-guard-v1",
            "processing_mode": "raw",
            "column_mapping": {"prompt": "prompt", "completion": "completion"},
        },
    )
    assert client.calls[1] == ("datasets.wait_for_completion", (DATASET_ID,), {})
    assert record.dataset == uploaded_record().dataset
    assert (record.train_file_sha256, record.train_rows) == (SHA, 1190)
    assert record.prompt_sha256 == prompt_sha256()


def test_upload_is_skipped_when_the_record_holds_this_file(tmp_path):
    client, record = FakeAdaption(), uploaded_record()
    assert upload(client, record, tmp_path / "f.jsonl", INFO, "dir3-guard-v1", now) is record
    assert client.calls == []


def test_upload_refuses_a_record_for_another_file(tmp_path):
    client = FakeAdaption()
    other = TrainingFileInfo(rows=1190, attack_rows=590, clean_rows=600, sha256="f" * 64)
    with pytest.raises(ValueError, match="another training file"):
        upload(client, uploaded_record(), tmp_path / "f.jsonl", other, "dir3-guard-v1", now)
    assert client.calls == []


def test_upload_checks_the_row_count(tmp_path):
    info = TrainingFileInfo(rows=1200, attack_rows=600, clean_rows=600, sha256=SHA)
    for counted in (1199, None):
        with pytest.raises(ValueError, match=f"{counted}.*1200"):
            upload(FakeAdaption(rows=counted), new_record(), tmp_path / "f.jsonl", info, "dir3-guard-v1", now)


@pytest.mark.parametrize("status", ["failed", "awaiting_input"])
def test_upload_says_why_a_dataset_is_not_ready(tmp_path, status):
    error = {"message": "the file has no completion column", "code": "E0100", "level": "error"}
    client = FakeAdaption(dataset={"status": status, "error_data": error})
    with pytest.raises(ValueError, match=f"{DATASET_ID}.*{status}.*no completion column"):
        upload(client, new_record(), tmp_path / "f.jsonl", INFO, "dir3-guard-v1", now)


def test_upload_notes_what_the_sdk_offers(tmp_path):
    record = upload(FakeAdaption(), new_record(), tmp_path / "f.jsonl", INFO, "dir3-guard-v1", now)
    assert record.sdk["datasets"] == ["get_status", "upload_file", "wait_for_completion"]
    assert record.sdk["autoscientist"] == ["create", "download", "get", "recommend_hyperparams", "wait_for_completion"]
    assert "version" in record.sdk


# --- the run -------------------------------------------------------------------------------------


def test_start_run_creates_once_with_chat_format_and_an_idempotency_key():
    client = FakeAdaption()
    record = started_record(client)
    assert client.calls == [
        ("autoscientist.recommend_hyperparams", (), {"dataset_id": DATASET_ID, "model": "Qwen/Qwen3.5-2B"}),
        (
            "autoscientist.create",
            (),
            {
                "dataset_id": DATASET_ID,
                "model": "Qwen/Qwen3.5-2B",
                "data_format": "chat",
                "max_iterations": 3,
                "hyperparams": RECOMMENDED,  # settings the server left open are not sent
                "idempotency_key": "dir3-guard-v1-0123456789abcdef",
            },
        ),
    ]
    assert idempotency_key(SHA) == "dir3-guard-v1-0123456789abcdef"
    assert (record.run.id, record.run.status, record.run.data_format) == (RUN_ID, "running", "chat")
    assert record.run.idempotency_key == "dir3-guard-v1-0123456789abcdef"
    assert record.run.created_at == "2026-12-22T10:00:06Z"  # the server's time
    assert record.run.finished_at is None


def test_epochs_replace_only_n_epochs():
    client = FakeAdaption()
    record = started_record(client, epochs=3)
    assert record.recommended == RECOMMENDED
    assert record.hyperparams == client.calls[1][2]["hyperparams"] == RECOMMENDED | {"n_epochs": 3.0}
    differing = {key for key in RECOMMENDED if record.recommended[key] != record.hyperparams[key]}
    assert differing == {"n_epochs"} and record.hyperparams.keys() == record.recommended.keys()

    client = FakeAdaption()
    record = started_record(client)
    assert record.hyperparams == record.recommended == client.calls[1][2]["hyperparams"] == RECOMMENDED


def test_start_run_never_creates_a_second_run():
    client = FakeAdaption()
    record = started_record(client)
    client.calls.clear()
    again = start_run(client, record, max_iterations=3, now=now, save=lambda r: pytest.fail("saved"), epochs=2)
    assert again is record
    assert client.calls == []


def test_start_run_needs_an_uploaded_dataset():
    client = FakeAdaption()
    with pytest.raises(ValueError, match="adaption-upload"):
        start_run(client, new_record(), max_iterations=1, now=now, save=lambda record: None)
    assert client.calls == []


def test_record_is_saved_right_after_create(tmp_path):
    """A run that is started costs money, so its id must be on disk before anything else can fail."""
    path = tmp_path / "guard_v1.json"
    client = FakeAdaption(errors={"autoscientist.get": ConnectionError("network gone")})
    calls_at_save = []

    def save(record: RunRecord) -> None:
        calls_at_save.append(client.methods())
        save_record(record, path)

    record = start_run(client, uploaded_record(), max_iterations=3, now=now, save=save)
    assert calls_at_save == [["autoscientist.recommend_hyperparams", "autoscientist.create"]]
    with pytest.raises(ConnectionError):
        wait_run(client, record, now)
    assert load_record(path).run.id == RUN_ID


def test_an_odd_answer_to_create_still_leaves_the_run_id_in_the_record():
    """The SDK does not validate answers, so a changed field must not lose the id of a paid run."""

    def odd(fields: dict) -> dict:
        if fields.get("id") != RUN_ID:
            return fields
        return {"id": RUN_ID, "status": None, "created_at": "soon", "max_iterations": "three", "best_hyperparams": "?"}

    saved = []
    client = FakeAdaption(shape=odd)
    start_run(client, uploaded_record(), max_iterations=3, now=now, save=saved.append)
    run = saved[0].run
    assert (run.id, run.status, run.max_iterations, run.best_hyperparams) == (RUN_ID, "unknown", None, None)
    assert run.created_at == "2026-12-22T09:30:00Z"  # now, since the server's time cannot be read


def test_wait_run_records_the_final_state():
    client = FakeAdaption()
    record = wait_run(client, started_record(client), now)
    assert client.calls[-2] == ("autoscientist.wait_for_completion", (RUN_ID,), {})
    run = record.run
    assert (run.status, run.iterations_completed, run.max_iterations) == ("succeeded", 2.0, 3.0)
    assert (run.target_win_rate, run.best_win_rate, run.download_available) == (0.7, 0.7857, True)
    assert run.best_hyperparams["lora_trainable_modules"] == "q_proj,v_proj"
    assert (run.created_at, run.finished_at) == ("2026-12-22T10:00:06Z", "2026-12-22T11:43:55Z")
    assert (run.data_format, run.idempotency_key) == ("chat", "dir3-guard-v1-0123456789abcdef")  # kept from the start


def test_wait_run_keeps_the_reason_of_a_failed_run():
    client = FakeAdaption(run={"status": "failed", "error": "out of memory", "download_available": False})
    record = wait_run(client, started_record(client), now)
    assert (record.run.status, record.run.error) == ("failed", "out of memory")

    with pytest.raises(ValueError, match="adaption-train"):
        wait_run(client, uploaded_record(), now)


# --- the adapter ---------------------------------------------------------------------------------


def test_download_records_artifact_and_adapter_hashes(tmp_path):
    artifact = pack("tar", ADAPTER_FILES)
    client = FakeAdaption(artifact=artifact)
    record = download(client, finished_record(client), tmp_path / "guard_v1", now)
    assert client.calls == [("autoscientist.download", (RUN_ID,), {})]
    assert (tmp_path / "guard_v1" / "artifact.bin").read_bytes() == artifact
    adapter = record.adapter
    assert (adapter.artifact_sha256, adapter.artifact_bytes) == (hashlib.sha256(artifact).hexdigest(), len(artifact))
    assert adapter.adapter_sha256 == hashlib.sha256(b"the weights of the adapter").hexdigest()
    assert adapter.files == sorted(ADAPTER_FILES)
    assert adapter.adapter_config == ADAPTER_CONFIG
    assert (adapter.tokenizer_source, adapter.downloaded_at) == ("adapter", "2026-12-22T09:30:00Z")


def test_an_artifact_without_tokenizer_files_uses_the_base_tokenizer(tmp_path):
    files = {name: data for name, data in ADAPTER_FILES.items() if not name.startswith("tokenizer")}
    client = FakeAdaption(artifact=pack("tar", files))
    assert download(client, finished_record(client), tmp_path, now).adapter.tokenizer_source == "base"


def unpacked(folder: Path) -> dict[str, bytes]:
    return {p.relative_to(folder).as_posix(): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


@pytest.mark.parametrize("kind", ARTIFACT_KINDS)
def test_zstd_gzip_and_plain_tar_and_zip_are_unpacked(tmp_path, kind):
    files = ADAPTER_FILES | {"extra/notes.txt": "ملاحظة".encode()}
    client = FakeAdaption(artifact=pack(kind, files))
    record = download(client, finished_record(client), tmp_path / "guard_v1", now)
    assert unpacked(tmp_path / "guard_v1" / "adapter") == files
    assert record.adapter.files == sorted(files)


@pytest.mark.parametrize("kind", ARTIFACT_KINDS)
def test_an_artifact_member_outside_the_folder_is_refused(tmp_path, kind):
    out = tmp_path / "guard_v1"
    for name in ("../evil.txt", "sub/../../evil.txt"):
        client = FakeAdaption(artifact=pack(kind, ADAPTER_FILES | {name: b"evil"}))
        with pytest.raises(ValueError, match="evil.txt.*outside"):
            download(client, finished_record(client), out, now)
    client = FakeAdaption(artifact=pack(kind, ADAPTER_FILES, link="shortcut"))
    with pytest.raises(ValueError, match="shortcut.*not a regular file"):
        download(client, finished_record(client), out, now)
    assert [p.name for p in tmp_path.rglob("*") if p.is_file()] == ["artifact.bin"]  # nothing was left behind


def test_unknown_artifact_format_is_refused(tmp_path):
    client = FakeAdaption(artifact=b"<html>sign in</html>")
    with pytest.raises(ValueError, match="unknown artifact format.*3c 68 74 6d 6c"):
        download(client, finished_record(client), tmp_path, now)


def test_an_artifact_without_an_adapter_is_refused_and_the_old_one_kept(tmp_path):
    client = FakeAdaption(artifact=pack("tar", ADAPTER_FILES))
    download(client, finished_record(client), tmp_path, now)
    nested = {f"best/{name}": data for name, data in ADAPTER_FILES.items()}
    for files in (nested, {"adapter_config.json": b"{}"}):
        client = FakeAdaption(artifact=pack("tar", files))
        with pytest.raises(ValueError, match="no adapter_model.safetensors.*adapter_config.json"):
            download(client, finished_record(client), tmp_path, now)
    assert unpacked(tmp_path / "adapter") == ADAPTER_FILES


def test_a_new_download_replaces_every_old_file(tmp_path):
    client = FakeAdaption(artifact=pack("tar", ADAPTER_FILES | {"old.txt": b"old"}))
    download(client, finished_record(client), tmp_path, now)
    client = FakeAdaption(artifact=pack("tar", ADAPTER_FILES))
    download(client, finished_record(client), tmp_path, now)
    assert unpacked(tmp_path / "adapter") == ADAPTER_FILES


def test_download_needs_a_finished_run(tmp_path):
    client = FakeAdaption(artifact=pack("tar", ADAPTER_FILES))
    record = started_record(client)
    client.calls.clear()
    with pytest.raises(ValueError, match="adaption-wait"):
        download(client, record, tmp_path, now)
    with pytest.raises(ValueError, match="adaption-train"):
        download(client, uploaded_record(), tmp_path, now)
    assert client.calls == []


# --- the SDK's own shapes ------------------------------------------------------------------------


@pytest.mark.parametrize("shape", [dict, as_objects], ids=["mapping", "object"])
def test_answers_may_be_mappings_or_objects(tmp_path, shape):
    client = FakeAdaption(artifact=pack("tar", ADAPTER_FILES), shape=shape)
    record = upload(client, new_record(), tmp_path / "f.jsonl", INFO, "dir3-guard-v1", now)
    record = start_run(client, record, max_iterations=3, now=now, save=lambda r: None)
    record = download(client, wait_run(client, record, now), tmp_path, now)
    assert (record.dataset.row_count, record.recommended, record.run.best_win_rate) == (1190, RECOMMENDED, 0.7857)
    assert (record.run.created_at, record.run.finished_at) == ("2026-12-22T10:00:06Z", "2026-12-22T11:43:55Z")


def test_every_call_and_answer_fits_the_installed_sdk(tmp_path):
    """The fake takes any argument, so the calls are checked against the SDK's own signatures and types here."""
    pytest.importorskip("adaption")
    from adaption.resources.autoscientist import AutoscientistResource
    from adaption.resources.datasets.datasets import DatasetsResource
    from adaption.types import AutoscientistRecommendHyperparamsResponse, AutoscientistRun, DatasetGetStatusResponse

    def sdk_types(fields: dict):
        if "hyperparams" in fields:
            return AutoscientistRecommendHyperparamsResponse(**fields)
        if "progress" in fields:
            return DatasetGetStatusResponse(**fields)
        return AutoscientistRun(**fields) if fields.get("id") == RUN_ID else as_objects(fields)

    client = FakeAdaption(artifact=pack("tar", ADAPTER_FILES), shape=sdk_types)
    path = tmp_path / "guard_v1.json"
    record = upload(client, new_record(), tmp_path / "f.jsonl", INFO, "dir3-guard-v1", now)
    record = start_run(client, record, max_iterations=3, now=now, save=lambda r: save_record(r, path), epochs=2)
    record = download(client, wait_run(client, record, now), tmp_path, now)
    save_record(record, path)
    assert load_record(path) == record
    assert (record.recommended, record.run.best_win_rate) == (RECOMMENDED, 0.7857)

    resources = {"datasets": DatasetsResource, "autoscientist": AutoscientistResource}
    for method, args, kwargs in client.calls:
        resource, name = method.split(".")
        inspect.signature(getattr(resources[resource], name)).bind(None, *args, **kwargs)  # TypeError when wrong
    assert set(client.methods()) >= {"datasets.upload_file", "autoscientist.create", "autoscientist.download"}


# --- the commands --------------------------------------------------------------------------------


@pytest.fixture
def bench(tmp_path, monkeypatch) -> Path:
    """A bench directory with a small training file; a command that builds a real client fails the test."""
    build_training_file(make_split("train")[1][:12], tmp_path / "train_file.jsonl", [])
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    monkeypatch.setenv("ADAPTION_API_KEY", SECRET)
    monkeypatch.setattr(commands, "_client", lambda: pytest.fail("a real client was built"))
    return tmp_path


def use(monkeypatch, client: FakeAdaption) -> FakeAdaption:
    monkeypatch.setattr(commands, "_client", lambda: client)
    return client


def test_the_four_commands_run_once_and_then_only_print_the_state(bench, monkeypatch, capsys):
    client = use(monkeypatch, FakeAdaption(rows=12, artifact=pack("zip", ADAPTER_FILES)))
    record_path = bench / "models" / "guard_v1.json"
    upload_command = ["adaption-upload", "--train-file", str(bench / "train_file.jsonl")]
    download_command = ["adaption-download", "--out", str(bench / "models" / "guard_v1")]

    assert cli.main(upload_command) == 0
    assert capsys.readouterr().out == "dataset ds-0001: succeeded, 12 rows\n"
    assert cli.main(upload_command) == 0
    assert capsys.readouterr().out == "already uploaded: dataset ds-0001 (same training file)\n"

    assert cli.main(["adaption-train", "--max-iterations", "3"]) == 0
    recommended, created = capsys.readouterr().out.splitlines()
    assert json.loads(recommended.removeprefix("recommended: ")) == RECOMMENDED
    assert created == "run run-0001 created"
    assert load_record(record_path).run.status == "running"
    assert cli.main(["adaption-train", "--max-iterations", "3"]) == 0
    assert capsys.readouterr().out == "run run-0001 already exists (status running); nothing started\n"

    assert cli.main(["adaption-wait"]) == 0
    assert capsys.readouterr().out == "run run-0001: succeeded, best win rate 0.7857\n"
    assert cli.main(download_command) == 0
    sha12 = hashlib.sha256(b"the weights of the adapter").hexdigest()[:12]
    assert capsys.readouterr().out == f"adapter {sha12} downloaded: 6 files\n"
    assert load_record(record_path).adapter.files == sorted(ADAPTER_FILES)
    assert client.methods().count("datasets.upload_file") == client.methods().count("autoscientist.create") == 1


def test_adaption_train_prints_the_settings_it_sent_when_they_differ(bench, monkeypatch, capsys):
    client = use(monkeypatch, FakeAdaption())
    save_record(uploaded_record(), bench / "models" / "guard_v1.json")
    assert cli.main(["adaption-train", "--max-iterations", "1", "--epochs", "3"]) == 0
    recommended, sent, created = capsys.readouterr().out.splitlines()
    assert json.loads(recommended.removeprefix("recommended: "))["n_epochs"] == 1.0
    assert json.loads(sent.removeprefix("sent: ")) == RECOMMENDED | {"n_epochs": 3.0}
    assert created == "run run-0001 created"
    assert client.calls[-1][2]["max_iterations"] == 1


def test_adaption_wait_fails_with_the_reason_when_the_run_failed(bench, monkeypatch, capsys):
    path = bench / "models" / "guard_v1.json"
    client = use(monkeypatch, FakeAdaption(run={"status": "failed", "best_win_rate": None, "error": "out of memory"}))
    save_record(started_record(client), path)
    assert cli.main(["adaption-wait"]) == 1
    assert capsys.readouterr().out == "run run-0001: failed, best win rate n/a; error: out of memory\n"
    assert load_record(path).run.error == "out of memory"


def test_adaption_upload_reads_the_counts_from_the_file(bench, monkeypatch, capsys):
    """Adaption says 11 rows, the file has 12: nothing may be noted as uploaded."""
    use(monkeypatch, FakeAdaption(rows=11))
    assert cli.main(["adaption-upload", "--train-file", str(bench / "train_file.jsonl")]) == 1
    printed = capsys.readouterr().out
    assert printed.count("\n") == 1 and "11" in printed and "12" in printed
    assert not (bench / "models" / "guard_v1.json").exists()


def test_commands_before_their_turn_say_what_to_run(bench, monkeypatch, capsys):
    client = use(monkeypatch, FakeAdaption())
    for argv in (["adaption-train", "--max-iterations", "1"], ["adaption-wait"], ["adaption-download", "--out", "x"]):
        assert cli.main(argv) == 1
        printed = capsys.readouterr().out
        assert printed.startswith(f"{argv[0]}: ") and printed.count("\n") == 1
        assert "guard_v1.json" in printed and "adaption-upload" in printed
    assert client.calls == []


def test_sdk_errors_are_one_line_with_their_class_and_real_cause(bench, monkeypatch, capsys):
    save_record(uploaded_record(), bench / "models" / "guard_v1.json")
    hidden = RuntimeError("Connection error.")
    hidden.__cause__ = OSError("name or service not known")  # the SDK hides the real cause behind its own message
    use(monkeypatch, FakeAdaption(errors={"autoscientist.create": hidden}))
    assert cli.main(["adaption-train", "--max-iterations", "1"]) == 1
    assert capsys.readouterr().out == (
        "adaption-train: OSError: name or service not known; reported as RuntimeError: Connection error.\n"
    )
    assert load_record(bench / "models" / "guard_v1.json").run is None


def test_no_secret_in_record_or_output(bench, monkeypatch, capsys):
    train_file = str(bench / "train_file.jsonl")
    signed = "https://bucket.example.com/uploads/ds-0001?X-Amz-Credential=AKIAFAKE&X-Amz-Signature=0011aabbccdd"
    errors = {"datasets.upload_file": RuntimeError(f"403 Forbidden for url '{signed}'\nkey {SECRET} was refused")}
    use(monkeypatch, FakeAdaption(errors=errors))
    assert cli.main(["adaption-upload", "--train-file", train_file]) == 1
    printed = capsys.readouterr()
    assert printed.out.startswith("adaption-upload: RuntimeError: 403 Forbidden for url 'https://bucket.example.com/")
    assert "was refused" in printed.out
    for hidden in (SECRET, "AKIAFAKE", "0011aabbccdd"):
        assert hidden not in printed.out + printed.err

    failed = {"status": "failed", "error": f"worker lost its key {SECRET}"}
    use(monkeypatch, FakeAdaption(rows=12, run=failed))
    assert cli.main(["adaption-upload", "--train-file", train_file]) == 0
    assert cli.main(["adaption-train", "--max-iterations", "1"]) == 0
    assert cli.main(["adaption-wait"]) == 1
    printed = capsys.readouterr()
    saved = (bench / "models" / "guard_v1.json").read_text(encoding="utf-8")
    assert "worker lost its key <redacted>" in printed.out and "worker lost its key <redacted>" in saved
    assert SECRET not in printed.out + printed.err + saved
