"""The Space scores the dev emails in one call, and the file it gives is one that compare.py reads."""

import json
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer

import pytest
from dir3_bench.guards.score_file import read_score_file
from dir3_bench.probe import file_sha256
from gate_files import ADAPTER, OTHER_ADAPTER, GateFiles
from guard_fixtures import write_jsonl
from tiny_lm import distinct_rows

from dir3_guard.score_space import main


@pytest.fixture
def space():
    """(its address, what it was asked, its answers): a Space as Gradio serves it, in this process."""
    asked, answers = [], {"adapter": ADAPTER, "event": "complete", "left_out": 0}

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            asked.append({"path": self.path, "token": self.headers["Authorization"], "texts": body["data"][0]})
            self.reply(json.dumps({"event_id": "e1"}))

        def do_GET(self):
            texts = asked[-1]["texts"][answers["left_out"] :]
            each = {"quote": None, "detail": "", "windows": 1, "score_ms": 70, "quote_ms": None, "engine": "zerogpu"}
            scores = [each | {"score": n / 1000, "adapter_sha256": answers["adapter"]} for n, _ in enumerate(texts)]
            self.reply(f"event: {answers['event']}\ndata: {json.dumps([scores])}\n\n")

        def reply(self, text):
            self.send_response(200)
            self.end_headers()
            self.wfile.write(text.encode())

        def log_message(self, *_):
            pass

    server = HTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://127.0.0.1:{server.server_port}", asked, answers
    server.shutdown()


@pytest.fixture
def dev(tmp_path, monkeypatch):
    """(the emails, the reference's scores of them)"""
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    monkeypatch.setenv("GUARD_TOKEN", "a made-up token")
    rows, files = distinct_rows("test")[:20], GateFiles(tmp_path)
    data = write_jsonl(rows, tmp_path / "dev.jsonl")
    header = {"split": "dev", "data_file": "dev.jsonl", "data_sha256": file_sha256(data)}
    for row in rows:
        reference = files.add_score(row.text(), 0.5, folder="dev", id=row.id, **header)
    return rows, reference


def test_the_file_has_the_form_that_compare_reads(dev, space, tmp_path):
    (rows, reference), (url, asked, _), out = dev, space, tmp_path / "space.jsonl"
    assert main(["--space", url, "--reference", str(reference), "--out", str(out)]) == 0
    assert [(call["path"], call["token"]) for call in asked] == [("/gradio_api/call/scores", "Bearer a made-up token")]
    assert asked[0]["texts"] == [row.text() for row in rows]
    (header, records), (known, _) = read_score_file(out), read_score_file(reference)
    assert header.model_copy(update={"started_at": known.started_at}) == known
    assert [(one.id, one.score) for one in records.values()] == [(row.id, n / 1000) for n, row in enumerate(rows)]


@pytest.mark.parametrize("wrong", [{"adapter": OTHER_ADAPTER}, {"event": "error"}, {"left_out": 1}])
def test_nothing_is_written_from_a_wrong_answer(dev, space, tmp_path, wrong):
    (_, reference), (url, _, answers), out = dev, space, tmp_path / "space.jsonl"
    answers |= wrong
    assert main(["--space", url, "--reference", str(reference), "--out", str(out)]) == 1
    assert not out.exists()
