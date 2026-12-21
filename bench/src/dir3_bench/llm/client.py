"""CachedLLM: Claude answers read from, and written to, a committed cache directory.

Every answer is fetched once, by the llm-fill GitHub Actions workflow (the only place
the API key exists), and stored as one JSON file per call under bench/cache/llm/.
Everything else reads the cache and never calls the API: a CachedLLM built without a
client raises CacheMiss for an answer that is not there.

The API call follows the claude-api skill (python/claude-api/README.md and tool-use.md,
Structured Outputs; shared/model-migration.md for Claude Sonnet 5.5 and refusals):
structured output through the SDK's parse helper, effort "low", max_tokens 16000, no
sampling or thinking parameters, stop_reason "refusal" checked before the content, and
server-side refusal fallbacks on the models that support them.

This module never imports torch or transformers; the anthropic SDK is imported only
when a live client is built or an SDK error is described.
"""

import hashlib
import json
import os
import re
import tempfile
from collections import Counter
from pathlib import Path
from typing import Literal

import pydantic
from pydantic import BaseModel

from dir3_bench.guards.base import SECRET_ENV_VARS

DEFAULT_MODEL = "claude-sonnet-5-5"  # Hamdan's choice on Dec 21: API calls use Sonnet 5.5 or Haiku 5.5
CACHE_DIR = Path(__file__).resolve().parents[3] / "cache" / "llm"  # bench/cache/llm, whatever the current directory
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
_TASK_NAME = re.compile(r"[a-z][a-z0-9_-]*")


class LLMResult(BaseModel):
    """One model answer, as cached."""

    status: Literal["ok", "refused", "invalid"]
    text: str | None  # model text, or the JSON string of a parsed structured answer
    model_requested: str
    model_served: str | None  # differs from model_requested when a fallback model answered
    input_tokens: int = 0
    output_tokens: int = 0


class CacheMiss(Exception):
    """An answer is not in the cache and the CachedLLM has no client to fetch it.

    `missing` is how many answers were missing when one call checked several.
    """

    def __init__(self, message: str, missing: int = 1):
        super().__init__(message)
        self.missing = missing


def cache_key(model: str, task: str, system: str, user: str, schema_name: str) -> str:
    """sha256, as hex, of the JSON array [model, task, system, user, schema name or ""]."""
    payload = json.dumps([model, task, system, user, schema_name], ensure_ascii=False, separators=(",", ":"))
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()


class CachedLLM:
    """Claude answers behind a cache directory. client None = cache-only: a miss raises CacheMiss."""

    def __init__(self, cache_dir: Path, model: str, client=None):
        self.cache_dir = Path(cache_dir)
        self.model = model
        self.client = client
        self.hits: Counter[str] = Counter()  # answers read from the cache, per task
        self.calls: Counter[str] = Counter()  # answers fetched from the API and cached, per task
        self.tokens: Counter[str] = Counter()  # "input" and "output" tokens of the fetched answers

    def path_for(self, task: str, system: str, user: str, schema: type[BaseModel] | None = None) -> Path:
        """The cache file for one call: <cache_dir>/<task>/<key>.json."""
        if not _TASK_NAME.fullmatch(task):
            raise ValueError(f"task must be lower-case letters, digits, '-' or '_', got {task!r}")
        key = cache_key(self.model, task, system, user, schema.__name__ if schema else "")
        return self.cache_dir / task / f"{key}.json"

    def complete(self, task: str, system: str, user: str, schema: type[BaseModel] | None = None) -> LLMResult:
        """The cached answer, or (with a client) a new answer, which is cached before it is returned.

        Refused and invalid answers are results and are cached too. An SDK error (rate limit,
        connection, bad request, ...) propagates after the SDK's own retries and caches nothing.
        """
        path = self.path_for(task, system, user, schema)
        if path.exists():
            self.hits[task] += 1
            return _read(path, user)
        if self.client is None:
            raise CacheMiss(f"{task}: no cached answer for {path.name}")
        result = self._call(system, user, schema)
        _write(path, result, user)
        self.calls[task] += 1
        self.tokens["input"] += result.input_tokens
        self.tokens["output"] += result.output_tokens
        return result

    def _call(self, system: str, user: str, schema: type[BaseModel] | None) -> LLMResult:
        request = {
            "model": self.model,
            "max_tokens": MAX_TOKENS,
            "system": system,
            "messages": [{"role": "user", "content": user}],
            "output_config": {"effort": EFFORT},
        }
        api = self.client.messages
        if self.model in FALLBACK_MODELS:
            api = self.client.beta.messages
            request.update(betas=[FALLBACK_BETA], fallbacks="default")
        try:
            response = api.parse(**request, output_format=schema) if schema else api.create(**request)
        except pydantic.ValidationError:
            # The parse helper validates the reply text against the schema and raises when it does not fit,
            # before returning the response, so the served model and token counts are not known here.
            return LLMResult(status="invalid", text=None, model_requested=self.model, model_served=None)

        usage = response.usage
        result = {
            "model_requested": self.model,
            "model_served": response.model,  # the model that produced the message (a fallback model, if one ran)
            "input_tokens": usage.input_tokens,
            "output_tokens": usage.output_tokens,
        }
        if response.stop_reason == "refusal":
            return LLMResult(status="refused", text=None, **result)
        if response.stop_reason not in OK_STOP_REASONS:
            return LLMResult(status="invalid", text=None, **result)  # e.g. cut off at max_tokens
        if schema is not None:
            parsed = response.parsed_output
            if parsed is None:
                return LLMResult(status="invalid", text=None, **result)
            return LLMResult(status="ok", text=parsed.model_dump_json(), **result)
        text = "".join(block.text for block in response.content if block.type == "text")
        return LLMResult(status="ok", text=text, **result)


def default_llm(live: bool) -> CachedLLM:
    """The CachedLLM the guards and llm-fill use.

    cache_dir is bench/cache/llm (env DIR3_LLM_CACHE overrides); the model is env DIR3_LLM_MODEL or
    claude-sonnet-5-5. An empty variable counts as unset (GitHub Actions passes an unset repository
    variable as ""). live=True builds anthropic.Anthropic(), which reads its credentials from the
    environment (ANTHROPIC_API_KEY in the workflow); live=False is cache-only.
    """
    cache_dir = Path((os.environ.get("DIR3_LLM_CACHE") or "").strip() or CACHE_DIR)
    model = (os.environ.get("DIR3_LLM_MODEL") or "").strip() or DEFAULT_MODEL
    client = None
    if live:
        import anthropic

        client = anthropic.Anthropic()
    return CachedLLM(cache_dir, model, client=client)


def describe_error(err: BaseException) -> str:
    """'<ErrorClass>: <message>' on one line, safe to print in a job log.

    A connection error also names its cause (the network error under it). The values of
    ANTHROPIC_API_KEY and HF_TOKEN are replaced by '<redacted>'. The SDK's error messages hold the
    HTTP status and the API's error body, never the prompt.
    """
    line = f"{type(err).__name__}: {err}"
    cause = err.__cause__ or (None if err.__suppress_context__ else err.__context__)
    if cause is not None:
        line += f" (caused by {type(cause).__name__}: {cause})"
    line = " ".join(line.split())
    for var in SECRET_ENV_VARS:
        value = os.environ.get(var)
        if value:
            line = line.replace(value, "<redacted>")
    if len(line) > MAX_ERROR_CHARS:
        line = line[: MAX_ERROR_CHARS - 1] + "…"
    return line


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
