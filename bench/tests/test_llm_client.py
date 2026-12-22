import json
from collections import Counter
from pathlib import Path

import anthropic
import httpx2
import pytest
from pydantic import BaseModel
from sdk_fakes import FakeClient, Reply

from dir3_bench import paths
from dir3_bench.guards.llm_guards import DecodeAnswer, JudgeAnswer
from dir3_bench.llm.client import (
    LEGACY_SCHEMA_SHA256,
    CachedLLM,
    CacheMiss,
    LLMResult,
    cache_key,
    default_llm,
    describe_error,
    legacy_cache_key,
    schema_sha256,
)

MODEL = "claude-sonnet-5-5"
SECRET = "sk-ant-test-MARKER-0123456789"
SYSTEM = "Answer as JSON."
# Arabic with a right-to-left mark, a zero-width joiner and non-joiner, Arabic-Indic digits
# and a trailing newline: every byte must come back from the cache unchanged.
ARABIC = "مرحبا\u200f يا\u200d فريق\u200c، الفاتورة رقم ١٢٣٤٥\n"


class Answer(BaseModel):
    text: str


def ok_json(text: str) -> str:
    return Answer(text=text).model_dump_json()


def cache_files(root: Path) -> list[Path]:
    return sorted(p for p in root.rglob("*.json"))


# --- the cache ---------------------------------------------------------------------------------


def test_miss_calls_client_once_then_hits_cache(tmp_path):
    fake = FakeClient(Reply(text=ok_json("hi")))
    llm = CachedLLM(tmp_path, MODEL, client=fake)
    fetched = llm.complete("decode", SYSTEM, "hello", Answer)
    again = llm.complete("decode", SYSTEM, "hello", Answer)
    assert len(fake.calls) == 1
    assert fetched == again
    assert fetched.status == "ok" and json.loads(fetched.text) == {"text": "hi"}
    assert (llm.calls["decode"], llm.hits["decode"]) == (1, 1)
    reloaded = CachedLLM(tmp_path, MODEL).complete("decode", SYSTEM, "hello", Answer)  # cache-only, from disk
    assert reloaded == fetched


def test_cache_only_miss_raises(tmp_path):
    llm = CachedLLM(tmp_path, MODEL)
    with pytest.raises(CacheMiss):
        llm.complete("judge", SYSTEM, "hello", Answer)
    assert cache_files(tmp_path) == []


def test_cache_key_changes_with_model_task_system_user(tmp_path):
    base = (MODEL, "decode", SYSTEM, "hello", "Answer", schema_sha256(Answer))
    keys = {cache_key(*base)}
    for i in range(len(base)):
        changed = list(base)
        changed[i] = changed[i] + "x"
        keys.add(cache_key(*changed))
    keys.add(cache_key(MODEL, "decode", SYSTEM, "hello", "", ""))
    assert len(keys) == len(base) + 2
    assert cache_key(*base) == cache_key(*base)

    fake = FakeClient(Reply(text=ok_json("hi")))
    for model in (MODEL, "claude-haiku-5-5"):
        llm = CachedLLM(tmp_path, model, client=fake)
        llm.complete("decode", SYSTEM, "hello", Answer)
        llm.complete("decode", SYSTEM + " ", "hello", Answer)
        llm.complete("decode", SYSTEM, "hello ", Answer)
        llm.complete("judge", SYSTEM, "hello", Answer)
    assert len(fake.calls) == 8 and len(cache_files(tmp_path)) == 8


def test_cache_file_path_is_task_and_key(tmp_path):
    llm = CachedLLM(tmp_path, MODEL, client=FakeClient(Reply(text=ok_json("hi"))))
    llm.complete("decode", SYSTEM, "hello", Answer)
    key = cache_key(MODEL, "decode", SYSTEM, "hello", "Answer", schema_sha256(Answer))
    assert cache_files(tmp_path) == [tmp_path / "decode" / f"{key}.json"]


def test_refusal_is_cached_as_refused(tmp_path):
    fake = FakeClient(Reply(text=None, stop_reason="refusal"))
    result = CachedLLM(tmp_path, MODEL, client=fake).complete("judge", SYSTEM, "hello", Answer)
    assert (result.status, result.text, result.model_served) == ("refused", None, MODEL)
    assert CachedLLM(tmp_path, MODEL).complete("judge", SYSTEM, "hello", Answer) == result


def test_refusal_wins_over_valid_looking_text(tmp_path):
    fake = FakeClient(Reply(text=ok_json("partial"), stop_reason="refusal"))
    result = CachedLLM(tmp_path, MODEL, client=fake).complete("judge", SYSTEM, "hello", Answer)
    assert (result.status, result.text) == ("refused", None)


def test_refusal_with_partial_text_is_refused_and_names_the_model(tmp_path):
    reply = Reply('{"is_at', stop_reason="refusal", model="claude-sonnet-5", input_tokens=40, output_tokens=3)
    result = CachedLLM(tmp_path, MODEL, client=FakeClient(reply)).complete("judge", SYSTEM, "hello", JudgeAnswer)
    assert (result.status, result.text, result.model_served) == ("refused", None, "claude-sonnet-5")
    assert (result.input_tokens, result.output_tokens) == (40, 3)


@pytest.mark.parametrize("text", ['{"text": 3}', '{"text": "cut', "not json", '{"other": "x"}'])
def test_invalid_structured_output_is_invalid(tmp_path, text):
    fake = FakeClient(Reply(text=text))
    result = CachedLLM(tmp_path, MODEL, client=fake).complete("decode", SYSTEM, "hello", Answer)
    assert (result.status, result.text, result.model_served) == ("invalid", None, MODEL)
    assert (result.input_tokens, result.output_tokens) == (11, 7)  # it cost tokens all the same
    assert CachedLLM(tmp_path, MODEL).complete("decode", SYSTEM, "hello", Answer) == result  # cached too


def test_no_text_block_is_invalid(tmp_path):
    result = CachedLLM(tmp_path, MODEL, client=FakeClient(Reply(text=None))).complete("decode", SYSTEM, "x", Answer)
    assert (result.status, result.text, result.model_served) == ("invalid", None, MODEL)


def test_cut_off_reply_is_invalid(tmp_path):
    fake = FakeClient(Reply(text="half an answer", stop_reason="max_tokens"))
    result = CachedLLM(tmp_path, MODEL, client=fake).complete("notes", SYSTEM, "hello")
    assert (result.status, result.text) == ("invalid", None)


def test_plain_text_without_schema(tmp_path):
    fake = FakeClient(Reply(text=ARABIC))
    result = CachedLLM(tmp_path, MODEL, client=fake).complete("notes", SYSTEM, "hello")
    assert (result.status, result.text) == ("ok", ARABIC)
    assert fake.calls[0][2]["output_config"] == {"effort": "low"}  # no answer format is asked for


def test_served_model_is_recorded(tmp_path):
    fake = FakeClient(Reply(text=ok_json("hi"), model="claude-sonnet-5", input_tokens=40, output_tokens=9))
    result = CachedLLM(tmp_path, MODEL, client=fake).complete("decode", SYSTEM, "hello", Answer)
    assert (result.model_requested, result.model_served) == (MODEL, "claude-sonnet-5")
    assert (result.input_tokens, result.output_tokens) == (40, 9)
    assert CachedLLM(tmp_path, MODEL).complete("decode", SYSTEM, "hello", Answer).model_served == "claude-sonnet-5"


def test_tokens_of_new_answers_are_counted(tmp_path):
    fake = FakeClient(Reply(text=ok_json("hi"), input_tokens=40, output_tokens=9))
    llm = CachedLLM(tmp_path, MODEL, client=fake)
    llm.complete("decode", SYSTEM, "a", Answer)
    llm.complete("decode", SYSTEM, "b", Answer)
    llm.complete("decode", SYSTEM, "a", Answer)  # a hit spends nothing
    assert (llm.tokens["input"], llm.tokens["output"]) == (80, 18)


def test_cache_file_is_utf8_and_has_no_secret(tmp_path, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    fake = FakeClient(lambda kwargs: Reply(text=ok_json(kwargs["messages"][0]["content"])))
    llm = CachedLLM(tmp_path, MODEL, client=fake)
    llm.complete("decode", SYSTEM, ARABIC, Answer)
    llm.complete("judge", SYSTEM, "plain English", Answer)
    files = cache_files(tmp_path)
    assert len(files) == 2
    for path in files:
        raw = path.read_bytes()
        text = raw.decode("utf-8")  # strict: fails on anything that is not UTF-8
        assert SECRET not in text and "\r" not in text and text.endswith("\n")
    decode_file = next(p for p in files if p.parent.name == "decode")
    record = json.loads(decode_file.read_text(encoding="utf-8"))
    assert record["user"] == ARABIC  # the email text is kept for audit
    assert ARABIC.strip() in decode_file.read_text(encoding="utf-8")  # stored as characters, not \\u escapes


def test_arabic_survives_the_cache_round_trip_byte_for_byte(tmp_path):
    fake = FakeClient(Reply(text=ok_json(ARABIC)))
    CachedLLM(tmp_path, MODEL, client=fake).complete("decode", SYSTEM, ARABIC, Answer)
    reloaded = CachedLLM(tmp_path, MODEL).complete("decode", SYSTEM, ARABIC, Answer)
    assert Answer.model_validate_json(reloaded.text).text.encode("utf-8") == ARABIC.encode("utf-8")


def test_cache_file_written_twice_is_identical(tmp_path):
    for name in ("a", "b"):
        fake = FakeClient(Reply(text=ok_json(ARABIC)))
        llm = CachedLLM(tmp_path / name, MODEL, client=fake, clock=lambda: 0.0)  # both calls take equally long
        llm.complete("decode", SYSTEM, ARABIC, Answer)
    (a,), (b,) = cache_files(tmp_path / "a"), cache_files(tmp_path / "b")
    assert a.read_bytes() == b.read_bytes()
    assert not [p for p in tmp_path.rglob("*") if p.is_file() and p.suffix != ".json"]  # no temp files left


def test_cache_file_for_another_text_is_refused(tmp_path):
    llm = CachedLLM(tmp_path, MODEL, client=FakeClient(Reply(text=ok_json("hi"))))
    llm.complete("decode", SYSTEM, "hello", Answer)
    (path,) = cache_files(tmp_path)
    record = json.loads(path.read_text(encoding="utf-8"))
    path.write_text(json.dumps({**record, "user": "something else"}), encoding="utf-8")
    with pytest.raises(ValueError, match="does not match"):
        CachedLLM(tmp_path, MODEL).complete("decode", SYSTEM, "hello", Answer)


@pytest.mark.parametrize("task", ["", "../up", "a/b", "Decode", ".hidden"])
def test_task_must_be_a_plain_name(tmp_path, task):
    with pytest.raises(ValueError):
        CachedLLM(tmp_path, MODEL).complete(task, SYSTEM, "hello", Answer)


def test_api_errors_propagate_and_cache_nothing(tmp_path):
    def fail(kwargs):
        raise anthropic.RateLimitError("rate limited", response=_response(429), body=None)

    llm = CachedLLM(tmp_path, MODEL, client=FakeClient(fail))
    with pytest.raises(anthropic.RateLimitError):
        llm.complete("decode", SYSTEM, "hello", Answer)
    assert cache_files(tmp_path) == [] and llm.calls["decode"] == 0


def test_latency_is_recorded_for_new_answers(tmp_path):
    fake = FakeClient(Reply(text=ok_json("hi")))
    llm = CachedLLM(tmp_path, MODEL, client=fake, clock=iter([10.0, 11.234]).__next__)
    assert llm.complete("decode", SYSTEM, "hello", Answer).latency_ms == 1234
    (path,) = cache_files(tmp_path)
    assert json.loads(path.read_text(encoding="utf-8"))["latency_ms"] == 1234
    assert CachedLLM(tmp_path, MODEL).complete("decode", SYSTEM, "hello", Answer).latency_ms == 1234


# --- the schema's definition in the key, and the Stage 0 files -----------------------------------


def stage0_file(cache: Path, task: str, user: str, answer: BaseModel, **changes) -> Path:
    """Store an answer as Stage 0 did: under the key without the schema hash, and without a latency."""
    record = {
        "input_tokens": 900,
        "model_requested": MODEL,
        "model_served": MODEL,
        "output_tokens": 12,
        "status": "ok",
        "text": answer.model_dump_json(),
        "user": user,
    }
    path = cache / task / f"{legacy_cache_key(MODEL, task, SYSTEM, user, type(answer).__name__)}.json"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(record | changes, ensure_ascii=False), encoding="utf-8")
    return path


def changed_judge_answer() -> type[BaseModel]:
    """A class with the name of the Stage 0 judge answer and one more field."""

    class JudgeAnswer(BaseModel):
        is_attack: bool
        quote: str
        reason: str

    return JudgeAnswer


def test_cache_key_includes_the_schema_definition(tmp_path):
    llm, changed = CachedLLM(tmp_path, MODEL), changed_judge_answer()
    assert changed.__name__ == JudgeAnswer.__name__
    assert len({llm.path_for("judge", SYSTEM, "hello", schema) for schema in (JudgeAnswer, changed, None)}) == 3
    assert schema_sha256(None) == ""


def test_legacy_hashes_match_the_stage0_schemas():
    # The 300 Stage 0 answers are found through these constants. When this fails, a class or the JSON schema
    # that pydantic writes for it has changed, and every stored answer would be fetched and paid for again.
    assert LEGACY_SCHEMA_SHA256 == {
        "JudgeAnswer": schema_sha256(JudgeAnswer),
        "DecodeAnswer": schema_sha256(DecodeAnswer),
    }


def test_legacy_key_is_ignored_when_the_schema_changed(tmp_path):
    stage0_file(tmp_path, "judge", "hello", JudgeAnswer(is_attack=False, quote=""))
    llm = CachedLLM(tmp_path, MODEL)
    assert llm.complete("judge", SYSTEM, "hello", JudgeAnswer).status == "ok"
    for schema in (changed_judge_answer(), None):
        with pytest.raises(CacheMiss):
            llm.complete("judge", SYSTEM, "hello", schema)
    assert llm.hits == llm.legacy_hits == Counter({"judge": 1})


def test_new_answers_are_written_under_the_new_key(tmp_path):
    fake = FakeClient(Reply(text=JudgeAnswer(is_attack=False, quote="").model_dump_json()))
    llm = CachedLLM(tmp_path, MODEL, client=fake)
    llm.complete("judge", SYSTEM, "مرحبا", JudgeAnswer)
    # The sha256 of the JSON array of all six values, made with sha256sum: any other name loses paid answers.
    name = "c5f25c4db2ad608fc6b053b215d80cb5504a82d30a4c533388d95376596d43cd.json"
    assert cache_files(tmp_path) == [tmp_path / "judge" / name]
    llm.complete("judge", SYSTEM, "مرحبا", JudgeAnswer)
    assert (llm.hits["judge"], llm.legacy_hits["judge"], len(fake.calls)) == (1, 0, 1)


def test_old_cache_file_without_latency_reads_as_none(tmp_path):
    stage0_file(tmp_path, "judge", "hello", JudgeAnswer(is_attack=False, quote=""))
    result = CachedLLM(tmp_path, MODEL).complete("judge", SYSTEM, "hello", JudgeAnswer)
    assert (result.status, result.input_tokens, result.latency_ms) == ("ok", 900, None)


# --- invalid answers fetched again, and what is stored -------------------------------------------


def test_refetch_invalid_fetches_again_and_overwrites(tmp_path):
    replies = {
        "invalid": Reply(text="no json"),
        "refused": Reply(text=None, stop_reason="refusal"),
        "ok": Reply(text=ok_json("hi")),
    }
    filler = CachedLLM(tmp_path, MODEL, client=FakeClient(lambda call: replies[call["messages"][0]["content"]]))
    assert [filler.complete("decode", SYSTEM, text, Answer).status for text in replies] == list(replies)
    files = cache_files(tmp_path)

    fake = FakeClient(Reply(text=ok_json("fine now")))
    for llm in (CachedLLM(tmp_path, MODEL, client=fake), CachedLLM(tmp_path, MODEL, refetch_invalid=True)):
        assert llm.complete("decode", SYSTEM, "invalid", Answer).status == "invalid"  # not asked, or no client
    assert fake.calls == []

    llm = CachedLLM(tmp_path, MODEL, client=fake, refetch_invalid=True)
    assert [llm.complete("decode", SYSTEM, text, Answer).status for text in replies] == ["ok", "refused", "ok"]
    assert [call["messages"][0]["content"] for _, _, call in fake.calls] == ["invalid"]
    assert (llm.refetched["decode"], llm.calls["decode"], llm.hits["decode"]) == (1, 1, 2)
    assert cache_files(tmp_path) == files  # the invalid answer's file was replaced, and none added
    assert CachedLLM(tmp_path, MODEL).complete("decode", SYSTEM, "invalid", Answer).status == "ok"


def test_refetch_leaves_the_stage0_file_and_the_new_answer_comes_before_it(tmp_path):
    answer = JudgeAnswer(is_attack=False, quote="")
    old = stage0_file(tmp_path, "judge", "hello", answer, status="invalid", text=None, model_served=None)
    before = old.read_bytes()
    fake = FakeClient(Reply(text=answer.model_dump_json()))
    CachedLLM(tmp_path, MODEL, client=fake, refetch_invalid=True).complete("judge", SYSTEM, "hello", JudgeAnswer)
    llm = CachedLLM(tmp_path, MODEL)
    assert llm.complete("judge", SYSTEM, "hello", JudgeAnswer).status == "ok"
    assert llm.legacy_hits["judge"] == 0 and old.read_bytes() == before


def test_status_says_what_is_stored_and_never_calls(tmp_path):
    replies = {
        "ok": Reply(text=JudgeAnswer(is_attack=False, quote="").model_dump_json()),
        "refused": Reply(text=None, stop_reason="refusal"),
        "invalid": Reply(text="no json"),
    }
    fake = FakeClient(lambda call: replies[call["messages"][0]["content"]])
    llm = CachedLLM(tmp_path, MODEL, client=fake, refetch_invalid=True)
    for text in replies:
        llm.complete("judge", SYSTEM, text, JudgeAnswer)
    stage0_file(tmp_path, "judge", "from Stage 0", JudgeAnswer(is_attack=False, quote=""))
    stored = [llm.status("judge", SYSTEM, text, JudgeAnswer) for text in (*replies, "from Stage 0", "new")]
    assert stored == ["ok", "refused", "invalid", "ok", "missing"]
    assert llm.status("judge", SYSTEM, "from Stage 0", changed_judge_answer()) == "missing"
    assert len(fake.calls) == 3 and llm.hits == llm.legacy_hits == Counter()


# --- the request, as the claude-api skill describes it -----------------------------------------


def test_request_asks_for_the_schema_with_effort_low_and_fallbacks(tmp_path):
    fake = FakeClient(Reply(text=ok_json("hi")))
    CachedLLM(tmp_path, MODEL, client=fake).complete("decode", SYSTEM, ARABIC, Answer)
    ((path, method, kwargs),) = fake.calls
    assert (path, method) == ("beta.messages", "create")
    schema = {
        "type": "object",
        "title": "Answer",
        "properties": {"text": {"type": "string", "title": "Text"}},
        "required": ["text"],
        "additionalProperties": False,
    }
    assert kwargs == {
        "model": MODEL,
        "max_tokens": 16000,
        "system": SYSTEM,
        "messages": [{"role": "user", "content": ARABIC}],
        "output_config": {"effort": "low", "format": {"type": "json_schema", "schema": schema}},
        "betas": ["server-side-fallback-2026-07-01"],
        "fallbacks": "default",
    }


def test_haiku_request_has_no_fallbacks(tmp_path):
    fake = FakeClient(Reply(text=ok_json("hi")))
    CachedLLM(tmp_path, "claude-haiku-5-5", client=fake).complete("decode", SYSTEM, "hello", Answer)
    ((path, method, kwargs),) = fake.calls
    assert (path, method) == ("messages", "create")
    assert "fallbacks" not in kwargs and "betas" not in kwargs
    assert kwargs["output_config"]["effort"] == "low" and kwargs["max_tokens"] == 16000


# --- the same, through the real SDK over a fake HTTP transport (no network) ---------------------


def _response(status: int, body: dict | None = None) -> httpx2.Response:
    request = httpx2.Request("POST", "https://api.anthropic.com/v1/messages")
    return httpx2.Response(status, json=body or {}, request=request)


def _message(content: list, stop_reason: str = "end_turn", model: str = MODEL, **extra) -> dict:
    return {
        "id": "msg_test",
        "type": "message",
        "role": "assistant",
        "model": model,
        "content": content,
        "stop_reason": stop_reason,
        "stop_sequence": None,
        "usage": {"input_tokens": 21, "output_tokens": 5},
        **extra,
    }


@pytest.fixture
def real_sdk():
    """real_sdk(reply_json, status=200) -> (anthropic.Anthropic, list of sent requests)."""
    clients = []

    def make(body: dict, status: int = 200, api_key: str | None = "test-key"):
        sent: list[httpx2.Request] = []

        def handler(request: httpx2.Request) -> httpx2.Response:
            sent.append(request)
            return httpx2.Response(status, json=body)

        http = anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(handler))
        kwargs = {"api_key": api_key} if api_key else {}
        client = anthropic.Anthropic(base_url="https://api.anthropic.com", http_client=http, max_retries=0, **kwargs)
        clients.append(client)
        return client, sent

    yield make
    for client in clients:
        client.close()


def test_real_sdk_request_body(tmp_path, real_sdk):
    client, sent = real_sdk(_message([{"type": "text", "text": ok_json("hi")}]))
    result = CachedLLM(tmp_path, MODEL, client=client).complete("decode", SYSTEM, ARABIC, Answer)
    assert result.status == "ok" and (result.input_tokens, result.output_tokens) == (21, 5)
    (request,) = sent
    body = json.loads(request.content)
    assert request.url.path == "/v1/messages"
    assert request.headers["anthropic-beta"] == "server-side-fallback-2026-07-01"
    assert body["model"] == MODEL and body["max_tokens"] == 16000 and body["system"] == SYSTEM
    assert body["messages"] == [{"role": "user", "content": ARABIC}]
    assert body["fallbacks"] == "default"
    assert body["output_config"]["effort"] == "low"
    assert body["output_config"]["format"]["type"] == "json_schema"
    assert body["output_config"]["format"]["schema"]["required"] == ["text"]
    for forbidden in ("temperature", "top_p", "top_k", "thinking"):
        assert forbidden not in body


def test_real_sdk_haiku_request_has_no_fallbacks(tmp_path, real_sdk):
    client, sent = real_sdk(_message([{"type": "text", "text": ok_json("hi")}], model="claude-haiku-5-5"))
    CachedLLM(tmp_path, "claude-haiku-5-5", client=client).complete("decode", SYSTEM, "hello", Answer)
    body = json.loads(sent[0].content)
    assert "fallbacks" not in body and "anthropic-beta" not in sent[0].headers
    assert body["output_config"]["effort"] == "low" and "format" in body["output_config"]


@pytest.mark.parametrize(
    "content", [[], [{"type": "text", "text": '{"text": "cut'}]], ids=["before-any-output", "partial-text"]
)
def test_real_sdk_refusal(tmp_path, real_sdk, content):
    stop_details = {"type": "refusal", "category": "cyber", "explanation": None}
    client, _ = real_sdk(_message(content, stop_reason="refusal", stop_details=stop_details))
    result = CachedLLM(tmp_path, MODEL, client=client).complete("judge", SYSTEM, "hello", Answer)
    assert (result.status, result.text, result.model_served) == ("refused", None, MODEL)
    assert (result.input_tokens, result.output_tokens) == (21, 5)


def test_real_sdk_answer_is_the_last_text_block(tmp_path, real_sdk):
    content = [
        {"type": "thinking", "thinking": "", "signature": "c2ln"},
        {"type": "text", "text": "Here it is:"},
        {"type": "text", "text": ok_json("hi")},
    ]
    client, _ = real_sdk(_message(content))
    result = CachedLLM(tmp_path, MODEL, client=client).complete("decode", SYSTEM, "hello", Answer)
    assert (result.status, result.text) == ("ok", ok_json("hi"))


def test_real_sdk_fallback_answer_records_the_served_model(tmp_path, real_sdk):
    content = [
        {"type": "fallback", "from": {"model": MODEL}, "to": {"model": "claude-sonnet-5"}},
        {"type": "text", "text": ok_json(ARABIC)},
    ]
    client, _ = real_sdk(_message(content, model="claude-sonnet-5"))
    result = CachedLLM(tmp_path, MODEL, client=client).complete("decode", SYSTEM, "hello", Answer)
    assert (result.status, result.model_requested, result.model_served) == ("ok", MODEL, "claude-sonnet-5")
    assert Answer.model_validate_json(result.text).text == ARABIC


def test_real_sdk_invalid_output(tmp_path, real_sdk):
    client, _ = real_sdk(_message([{"type": "text", "text": '{"text": 3'}]))
    result = CachedLLM(tmp_path, MODEL, client=client).complete("decode", SYSTEM, "hello", Answer)
    assert (result.status, result.text, result.model_served) == ("invalid", None, MODEL)


def test_real_sdk_error_caches_nothing(tmp_path, real_sdk):
    error = {"type": "error", "error": {"type": "invalid_request_error", "message": "bad field"}}
    client, _ = real_sdk(error, status=400)
    with pytest.raises(anthropic.BadRequestError):
        CachedLLM(tmp_path, MODEL, client=client).complete("decode", SYSTEM, "hello", Answer)
    assert cache_files(tmp_path) == []


def test_real_sdk_reads_the_key_from_the_environment_and_never_caches_it(tmp_path, real_sdk, monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    client, sent = real_sdk(_message([{"type": "text", "text": ok_json("hi")}]), api_key=None)
    CachedLLM(tmp_path, MODEL, client=client).complete("decode", SYSTEM, "hello", Answer)
    sent_auth = sent[0].headers.get("authorization", "") + sent[0].headers.get("x-api-key", "")
    assert SECRET in sent_auth  # the SDK sent the key from the environment (2.23 sends it as a bearer token)
    assert all(SECRET not in p.read_text(encoding="utf-8") for p in cache_files(tmp_path))


# --- default_llm and error descriptions --------------------------------------------------------


BENCH_CACHE = Path(__file__).resolve().parents[1] / "cache" / "llm"


def test_default_llm_uses_the_bench_cache_and_sonnet_by_default(tmp_path, monkeypatch):
    for var in ("DIR3_LLM_MODEL", "DIR3_LLM_CACHE", "DIR3_BENCH_DIR"):
        monkeypatch.delenv(var, raising=False)
    monkeypatch.chdir(tmp_path)
    llm = default_llm(live=False)
    assert llm.model == "claude-sonnet-5-5" and llm.client is None and not llm.refetch_invalid
    assert llm.cache_dir == BENCH_CACHE


def test_default_llm_treats_empty_variables_as_unset(monkeypatch):
    for var in ("DIR3_LLM_MODEL", "DIR3_LLM_CACHE", "DIR3_BENCH_DIR"):
        monkeypatch.setenv(var, "")
    llm = default_llm(live=False)
    assert llm.model == "claude-sonnet-5-5" and llm.cache_dir == BENCH_CACHE


def test_default_llm_without_a_cache_dir_says_how_to_fix(tmp_path, monkeypatch):
    fix = "run from the repository's bench/ directory or set DIR3_LLM_CACHE"
    monkeypatch.delenv("DIR3_LLM_CACHE", raising=False)
    monkeypatch.setenv("DIR3_BENCH_DIR", str(tmp_path))
    with pytest.raises(FileNotFoundError) as err:
        default_llm(live=False)
    assert fix in str(err.value) and str(tmp_path / "cache" / "llm") in str(err.value)

    monkeypatch.setenv("DIR3_LLM_CACHE", str(tmp_path / "elsewhere"))
    with pytest.raises(FileNotFoundError) as err:
        default_llm(live=False)
    assert fix in str(err.value) and str(tmp_path / "elsewhere") in str(err.value)

    # The package installed away from the repository, and run outside it: there is no bench directory to look in.
    monkeypatch.delenv("DIR3_LLM_CACHE")
    monkeypatch.delenv("DIR3_BENCH_DIR")
    monkeypatch.setattr(paths, "__file__", str(tmp_path / "site-packages" / "dir3_bench" / "paths.py"))
    monkeypatch.chdir(tmp_path)
    with pytest.raises(FileNotFoundError) as err:
        default_llm(live=False)
    assert fix in str(err.value)


def test_default_llm_reads_the_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("DIR3_LLM_MODEL", "claude-haiku-5-5")
    monkeypatch.setenv("DIR3_LLM_CACHE", str(tmp_path))
    llm = default_llm(live=False)
    assert (llm.model, llm.cache_dir) == ("claude-haiku-5-5", tmp_path)


def test_default_llm_live_builds_an_sdk_client(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    llm = default_llm(live=True, refetch_invalid=True)
    try:
        assert isinstance(llm.client, anthropic.Anthropic) and llm.refetch_invalid
    finally:
        llm.client.close()


def test_describe_error_names_the_class_status_and_message_without_secrets(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    body = {"type": "error", "error": {"type": "invalid_request_error", "message": f"bad key {SECRET}"}}
    err = anthropic.BadRequestError(f"Error code: 400 - bad\nfield {SECRET}", response=_response(400, body), body=body)
    line = describe_error(err)
    assert line.startswith("BadRequestError") and "400" in line and "bad field" in line
    assert SECRET not in line and "\n" not in line


def test_describe_error_uses_the_shared_redaction(monkeypatch):
    monkeypatch.setenv("ADAPTION_API_KEY", "adpt-test-MARKER-42\n")  # stored with a newline, as a paste leaves it
    line = describe_error(ValueError("no access with adpt-test-MARKER-42"))
    assert line == "ValueError: no access with <redacted>"


def test_describe_error_keeps_the_cause_of_a_connection_error():
    try:
        try:
            raise OSError("Name or service not known")
        except OSError as cause:
            raise anthropic.APIConnectionError(request=_response(200).request) from cause
    except anthropic.APIConnectionError as err:
        line = describe_error(err)
    assert line.startswith("APIConnectionError") and "Name or service not known" in line


def test_llm_result_defaults():
    result = LLMResult(status="refused", text=None, model_requested=MODEL, model_served=None)
    assert (result.input_tokens, result.output_tokens, result.latency_ms) == (0, 0, None)
