"""What a finished small guard leaves behind, made in a temporary folder: its run record, its score files,
the cut-offs and Claude's stored answers. The registry's guards read these as they read the committed ones."""

import hashlib
import json
from pathlib import Path

from dir3_bench.adaption_run import AdapterInfo, RunRecord, save_record
from dir3_bench.cutoffs import MAX_BAND_SHARE, PROCEDURE, CutoffsFile, write_cutoffs
from dir3_bench.guard_prompt import BASE_REVISION, prompt_sha256
from dir3_bench.guards.llm_guards import DECODE_SYSTEM, JUDGE_SYSTEM, DecodeAnswer, JudgeAnswer
from dir3_bench.guards.registry import BuildContext
from dir3_bench.guards.score_file import ScoreHeader, ScoreRecord, append_score, text_sha256
from dir3_bench.llm.client import CachedLLM, LLMResult
from dir3_bench.paths import GUARD_RUN

ADAPTER = "ad" * 32
OTHER_ADAPTER = "0" * 64
MODEL = "claude-sonnet-5-5"
DEV_SHA256 = "d" * 64


class GateFiles:
    """The files in one folder, laid out like the bench folder, and the context that points at them."""

    def __init__(self, folder: Path):
        self.scores_dir = folder / "results" / "guard"
        self.record = folder / "models" / f"{GUARD_RUN}.json"
        self.cutoffs = self.scores_dir / "cutoffs_v2.json"
        self.llm = CachedLLM(folder / "cache" / "llm", MODEL)
        self.llm.cache_dir.mkdir(parents=True)

    def context(self) -> BuildContext:
        cutoffs = self.cutoffs if self.cutoffs.exists() else None
        return BuildContext(llm=self.llm, scores_dir=self.scores_dir, record=self.record, cutoffs=cutoffs)

    def write_record(self, adapter: str | None = ADAPTER) -> Path:
        """The run record; adapter None: a run that has not given one yet."""
        info = adapter and AdapterInfo(
            artifact_sha256="a" * 64,
            artifact_bytes=1,
            adapter_sha256=adapter,
            files=[],
            adapter_config={},
            tokenizer_source="adapter",
            downloaded_at="2026-12-22T02:03:16Z",
        )
        save_record(RunRecord(prompt_sha256=prompt_sha256(), adapter=info), self.record)
        return self.record

    def write_cutoffs(
        self, low: float, high: float, adapter: str = ADAPTER, on_device: float | None = 0.5, **fields
    ) -> Path:
        cutoffs = CutoffsFile(
            procedure=PROCEDURE,
            max_band_share=MAX_BAND_SHARE,
            low=low,
            high=high,
            on_device=on_device,
            dev_file="data/probe/probe_v1.jsonl",
            dev_sha256=DEV_SHA256,
            scores_file="results/guard/dev/scores.jsonl",
            scores_sha256="5" * 64,
            adapter_sha256=adapter,
            dev={},
            chosen_at="2026-12-22T03:00:00Z",
            code_commit=None,
        ).model_copy(update=fields)
        write_cutoffs(cutoffs, self.cutoffs)
        return self.cutoffs

    def add_score(
        self, text: str, score: float | None, *, folder: str = "test", adapter: str = ADAPTER, **fields
    ) -> Path:
        """One more line in <folder>/scores.jsonl. A field of the header or of the score can be given by name.

        Test scores name the cut-offs that are there when they are made, as guard-score writes them."""
        split = folder if folder in ("dev", "test") else "test"
        fixed = split == "test" and self.cutoffs.exists()
        header = {
            "adapter_sha256": adapter,
            "base_revision": BASE_REVISION,
            "prompt_sha256": prompt_sha256(),
            "max_tokens": 2048,
            "stride": 128,
            "max_quote_tokens": 128,
            "data_file": "data/guard/test_v1.jsonl",
            "data_sha256": "e" * 64,
            "split": split,
            "quote_from": None,
            "cutoffs_sha256": hashlib.sha256(self.cutoffs.read_bytes()).hexdigest() if fixed else None,
            "started_at": "2026-12-22T04:00:00Z",
        }
        record = {
            "id": f"id of {text[:20]}",
            "text_sha256": text_sha256(text),
            "score": score,
            "status": "error" if score is None else "ok",
            "detail": "",
            "quote": None,
            "windows": 1,
            "score_ms": 5000,
            "quote_ms": None,
        }
        path = self.scores_dir / folder / "scores.jsonl"
        header |= {name: value for name, value in fields.items() if name in header}
        record |= {name: value for name, value in fields.items() if name in record}
        append_score(path, ScoreHeader(**header), ScoreRecord(**record))
        return path

    def add_answer(self, text: str, is_attack: bool | None, quote: str = "", **fields) -> Path:
        """The Claude judge's stored answer about an email; is_attack None: `status` says what came instead."""
        answer = None if is_attack is None else JudgeAnswer(is_attack=is_attack, quote=quote).model_dump_json()
        return self._store(self.llm.path_for("judge", JUDGE_SYSTEM, text, JudgeAnswer), text, answer, fields)

    def add_decode(self, text: str, decoded: str, **fields) -> Path:
        """Claude's stored rewriting of an email."""
        answer = DecodeAnswer(text=decoded).model_dump_json()
        return self._store(self.llm.path_for("decode", DECODE_SYSTEM, text, DecodeAnswer), text, answer, fields)

    def _store(self, path: Path, text: str, answer: str | None, fields: dict) -> Path:
        given = {"status": "ok", "model_requested": self.llm.model, "model_served": self.llm.model, "latency_ms": 1000}
        record = LLMResult(**given | {"text": answer} | fields).model_dump() | {"user": text}
        path.parent.mkdir(exist_ok=True)
        path.write_text(json.dumps(record, ensure_ascii=False), encoding="utf-8")
        return path
