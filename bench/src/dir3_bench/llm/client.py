"""CachedLLM: Claude answers read from, and written to, a committed cache directory.

Every answer is fetched once, by the llm-fill GitHub Actions workflow (the only place
the API key exists), and stored as one JSON file per call under bench/cache/llm/.
Everything else reads the cache and never calls the API: a CachedLLM built without a
client raises CacheMiss for an answer that is not there.

An answer's file name is a hash of the whole question, the definition of the answer's
schema included. The Stage 0 answers have names without that definition; they are found
under those as long as the schema is still the one they were asked with.

The API call follows the claude-api skill (python/claude-api/README.md and tool-use.md,
Structured Outputs, Raw Schema; shared/model-migration.md for Claude Sonnet 5.5 and
refusals): messages.create with the schema in output_config.format, effort "low",
max_tokens 16000, no sampling or thinking parameters, and server-side refusal fallbacks
on the models that support them. The SDK's parse helper sends the same request, but it
raises on text that does not fit the schema before it returns the response, so a refusal
that stopped partway would read as an invalid answer of an unknown model.

This module never imports torch or transformers; the anthropic SDK is imported only
when a live client is built or a request with a schema is made.
"""

import hashlib
import json
import os
import re
import tempfile
import time
from collections import Counter
from collections.abc import Callable
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ValidationError

from dir3_bench.guards.base import redact
from dir3_bench.paths import bench_dir

DEFAULT_MODEL = "claude-sonnet-5-5"  # Hamdan's choice on Dec 21: API calls use Sonnet 5.5 or Haiku 5.5
MAX_TOKENS = 16000
EFFORT = "low"
# Models that Anthropic's documentation names for server-side refusal fallbacks ("default" form). Claude Haiku 5.5
# has none, nor has Claude Opus 4.8, itself a fallback model. Fallbacks need the beta endpoint and this beta header.
FALLBACK_MODELS = frozenset(
    {
        "claude-sonnet-5-6",
        "claude-sonnet-5-5",
        "claude-opus-5-6",
        "claude-opus-5-5",
        "claude-opus-5",
        "claude-fable-5-1",
        "claude-fable-5-2",
    }
)
FALLBACK_BETA = "server-side-fallback-2026-07-01"
OK_STOP_REASONS = ("end_turn", "stop_sequence")
MAX_ERROR_CHARS = 1000
# schema_sha256 of the two schemas the Stage 0 answers were asked with. A schema with another definition never
# reads a Stage 0 file, whatever its name.
LEGACY_SCHEMA_SHA256 = {
    "JudgeAnswer": "cf0aa3805291689b6f47775db4ecb88c8648d00912f6a3c39b41ae7a2cd06ddf",
    "DecodeAnswer": "1542f418f9c305b5b2e4b7a9242820d1e47fd386e86d40d606ead44b8bd0e4e7",
}
_TASK_NAME = re.compile(r"[a-z][a-z0-9_-]*")
Status = Literal["ok", "refused", "invalid"]


class LLMResult(BaseModel):
    """One model answer, as cached."""

    status: Status
    text: str | None  # model text, or the JSON string of a parsed structured answer
    model_requested: str
    model_served: str | None  # differs from model_requested when a fallback model answered
    input_tokens: int = 0
    output_tokens: int = 0
    latency_ms: int | None = None  # wall time of the API call, the SDK's retries included; None in Stage 0 files


class CacheMiss(Exception):
    """An answer is not in the cache and the CachedLLM has no client to fetch it.

    `missing` is how many answers were missing when one call checked several.
    """

    def __init__(self, message: str, missing: int = 1):
        super().__init__(message)
        self.missing = missing


def schema_sha256(schema: type[BaseModel] | None) -> str:
    """sha256, as hex, of the schema's JSON Schema with sorted keys and no spaces; "" without a schema."""
    if schema is None:
        return ""
    return _sha256(json.dumps(schema.model_json_schema(), sort_keys=True, separators=(",", ":")))


def cache_key(model: str, task: str, system: str, user: str, schema_name: str, schema_hash: str) -> str:
    """sha256, as hex, of the JSON array of all six; the last two are "" for a call without a schema."""
    return _json_sha256([model, task, system, user, schema_name, schema_hash])


def legacy_cache_key(model: str, task: str, system: str, user: str, schema_name: str) -> str:
    """The key of the Stage 0 files: the same without the schema's hash."""
    return _json_sha256([model, task, system, user, schema_name])


class CachedLLM:
    """Claude answers behind a cache directory. client None = cache-only: a miss raises CacheMiss.

    With refetch_invalid and a client, an invalid answer in the cache is fetched again; a refused one stays.
    """

    def __init__(
        self,
        cache_dir: Path,
        model: str,
        client=None,
        refetch_invalid: bool = False,
        clock: Callable[[], float] = time.perf_counter,
    ):
        self.cache_dir = Path(cache_dir)
        self.model = model
        self.client = client
        self.refetch_invalid = refetch_invalid
        self.clock = clock
        self.hits: Counter[str] = Counter()  # answers read from the cache, per task
        self.legacy_hits: Counter[str] = Counter()  # those of them read from a Stage 0 file
        self.calls: Counter[str] = Counter()  # answers fetched from the API and cached, per task
        self.refetched: Counter[str] = Counter()  # those of them that replaced an invalid answer
        self.tokens: Counter[str] = Counter()  # "input" and "output" tokens of the fetched answers

    def path_for(self, task: str, system: str, user: str, schema: type[BaseModel] | None = None) -> Path:
        """The cache file for one call: <cache_dir>/<task>/<key>.json."""
        if not _TASK_NAME.fullmatch(task):
            raise ValueError(f"task must be lower-case letters, digits, '-' or '_', got {task!r}")
        name = schema.__name__ if schema else ""
        return self.cache_dir / task / f"{cache_key(self.model, task, system, user, name, schema_sha256(schema))}.json"

    def complete(self, task: str, system: str, user: str, schema: type[BaseModel] | None = None) -> LLMResult:
        """The cached answer, or (with a client) a new answer, which is cached before it is returned.

        Refused and invalid answers are results and are cached too. An SDK error (rate limit,
        connection, bad request, ...) propagates after the SDK's own retries and caches nothing.
        """
        path = self.path_for(task, system, user, schema)
        found = self._find(path, task, system, user, schema)
        if found is not None:
            cached = _read(found, user)
            if not (cached.status == "invalid" and self.refetch_invalid and self.client is not None):
                self.hits[task] += 1
                if found != path:
                    self.legacy_hits[task] += 1
                return cached
        if self.client is None:
            raise CacheMiss(f"{task}: no cached answer for {path.name}")
        result = self._call(system, user, schema)
        _write(path, result, user)
        self.calls[task] += 1
        if found is not None:
            self.refetched[task] += 1
        self.tokens["input"] += result.input_tokens
        self.tokens["output"] += result.output_tokens
        return result

    def status(
        self, task: str, system: str, user: str, schema: type[BaseModel] | None = None
    ) -> Literal["ok", "refused", "invalid", "missing"]:
        """What the cache holds for one call. Never calls the API, and counts as no read."""
        found = self._find(self.path_for(task, system, user, schema), task, system, user, schema)
        return "missing" if found is None else _read(found, user).status

    def _find(self, path: Path, task: str, system: str, user: str, schema: type[BaseModel] | None) -> Path | None:
        """The file with the answer: `path`, else the Stage 0 file when the schema is still the Stage 0 one."""
        if path.exists():
            return path
        if schema is None or schema_sha256(schema) != LEGACY_SCHEMA_SHA256.get(schema.__name__):
            return None
        legacy = path.with_name(f"{legacy_cache_key(self.model, task, system, user, schema.__name__)}.json")
        return legacy if legacy.exists() else None

    def _call(self, system: str, user: str, schema: type[BaseModel] | None) -> LLMResult:
        output_config: dict = {"effort": EFFORT}
        if schema is not None:
            import anthropic

            output_config["format"] = {"type": "json_schema", "schema": anthropic.transform_schema(schema)}
        request = {
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "system": system,
            "messages": [{"role": "user", "content": user}],
            "output_config": output_config,
        }
        api = self.client.messages
        if self.model in FALLBACK_MODELS:
            api = self.client.beta.messages
            request.update(betas=[FALLBACK_BETA], fallbacks="default")
        started = self.clock()
        response = api.create(**request)
        latency_ms = round((self.clock() - started) * 1000)
        status, text = _parse_reply(response, schema)
        return LLMResult(
            status=status,
            text=text,
            model_requested=self.model,
            model_served=response.model,  # the model that produced the message (a fallback model, if one ran)
            input_tokens=response.usage.input_tokens,
            output_tokens=response.usage.output_tokens,
            latency_ms=latency_ms,
        )


def default_llm(live: bool, refetch_invalid: bool = False) -> CachedLLM:
    """The CachedLLM the guards and llm-fill use.

    cache_dir is bench/cache/llm (env DIR3_LLM_CACHE overrides); the model is env DIR3_LLM_MODEL or
    claude-sonnet-5-5. An empty variable counts as unset (GitHub Actions passes an unset repository
    variable as ""). live=True builds anthropic.Anthropic(), which reads its credentials from the
    environment (ANTHROPIC_API_KEY in the workflow); live=False is cache-only. Raises FileNotFoundError
    when there is no cache directory: every answer would read as missing.
    """
    cache_dir = _cache_dir()
    model = (os.environ.get("DIR3_LLM_MODEL") or "").strip() or DEFAULT_MODEL
    client = None
    if live:
        import anthropic

        client = anthropic.Anthropic()
    return CachedLLM(cache_dir, model, client=client, refetch_invalid=refetch_invalid)


def describe_error(err: BaseException) -> str:
    """'<ErrorClass>: <message>' on one line, safe to print in a job log.

    A connection error also names its cause (the network error under it). redact hides the values of
    the keys. The SDK's error messages hold the HTTP status and the API's error body, never the prompt.
    """
    line = f"{type(err).__name__}: {err}"
    cause = err.__cause__ or (None if err.__suppress_context__ else err.__context__)
    if cause is not None:
        line += f" (caused by {type(cause).__name__}: {cause})"
    line = redact(" ".join(line.split()))
    if len(line) > MAX_ERROR_CHARS:
        line = line[: MAX_ERROR_CHARS - 1] + "…"
    return line


def _parse_reply(response, schema: type[BaseModel] | None) -> tuple[Status, str | None]:
    """The status and text of a response. stop_reason comes before the content: a refusal may hold the start of
    an answer, which is no answer."""
    if response.stop_reason == "refusal":
        return "refused", None
    if response.stop_reason not in OK_STOP_REASONS:
        return "invalid", None  # e.g. cut off at max_tokens
    texts = [block.text for block in response.content if block.type == "text"]
    if schema is None:
        return "ok", "".join(texts)
    if not texts:
        return "invalid", None
    try:
        return "ok", schema.model_validate_json(texts[-1]).model_dump_json()  # the last text block holds the JSON
    except ValidationError:
        return "invalid", None


def _cache_dir() -> Path:
    fix = "run from the repository's bench/ directory or set DIR3_LLM_CACHE"
    named = (os.environ.get("DIR3_LLM_CACHE") or "").strip()
    try:
        path = Path(named) if named else bench_dir() / "cache" / "llm"
    except FileNotFoundError as err:
        raise FileNotFoundError(f"no answer cache: {err}; {fix}") from err
    if not path.is_dir():
        raise FileNotFoundError(f"no answer cache at {path}: {fix}")
    return path


def _json_sha256(values: list[str]) -> str:
    return _sha256(json.dumps(values, ensure_ascii=False, separators=(",", ":")))


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def _read(path: Path, user: str) -> LLMResult:
    record = json.loads(path.read_text(encoding="utf-8"))
    if record.pop("user", None) != user:
        raise ValueError(f"cache file {path} does not match its key: it holds the answer for another text")
    return LLMResult.model_validate(record)


def _write(path: Path, result: LLMResult, user: str) -> None:
    """Write the answer and the user text as UTF-8 JSON (characters unescaped, keys sorted), atomically."""
    record = {**result.model_dump(), "user": user}
    text = json.dumps(record, ensure_ascii=False, indent=2, sort_keys=True) + "\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=path.parent, prefix=".tmp-", suffix=".part")
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
        os.chmod(tmp, 0o644)  # mkstemp creates the file readable by its owner only
        os.replace(tmp, path)
    except BaseException:
        Path(tmp).unlink(missing_ok=True)
        raise
