import json
from pathlib import Path

import anthropic
import httpx2
import pytest
from pydantic import BaseModel
from sdk_fakes import FakeClient, Reply

from dir3_bench.llm import client as llm_client
from dir3_bench.llm.client import CachedLLM, CacheMiss, LLMResult, cache_key, default_llm, describe_error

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
    base = (MODEL, "decode", SYSTEM, "hello", "Answer")
    keys = {cache_key(*base)}
    for i in range(len(base)):
        changed = list(base)
        changed[i] = changed[i] + "x"
        keys.add(cache_key(*changed))
    keys.add(cache_key(MODEL, "decode", SYSTEM, "hello", ""))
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
    key = cache_key(MODEL, "decode", SYSTEM, "hello", "Answer")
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


@pytest.mark.parametrize("text", ['{"text": 3}', '{"text": "cut', "not json", '{"other": "x"}'])
def test_invalid_structured_output_is_invalid(tmp_path, text):
    fake = FakeClient(Reply(text=text))
    result = CachedLLM(tmp_path, MODEL, client=fake).complete("decode", SYSTEM, "hello", Answer)
    assert (result.status, result.text) == ("invalid", None)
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
    assert fake.calls[0][1] == "create" and "output_format" not in fake.calls[0][2]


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
        CachedLLM(tmp_path / name, MODEL, client=FakeClient(Reply(text=ok_json(ARABIC)))).complete(
            "decode", SYSTEM, ARABIC, Answer
        )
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


# --- the request, as the claude-api skill describes it -----------------------------------------


def test_request_uses_parse_with_effort_low_and_fallbacks(tmp_path):
    fake = FakeClient(Reply(text=ok_json("hi")))
    CachedLLM(tmp_path, MODEL, client=fake).complete("decode", SYSTEM, ARABIC, Answer)
    ((path, method, kwargs),) = fake.calls
    assert (path, method) == ("beta.messages", "parse")
    assert kwargs == {
        "model": MODEL,
        "max_tokens": 16000,
        "system": SYSTEM,
        "messages": [{"role": "user", "content": ARABIC}],
        "output_config": {"effort": "low"},
        "output_format": Answer,
        "betas": ["server-side-fallback-2026-07-01"],
        "fallbacks": "default",
    }


def test_haiku_request_has_no_fallbacks(tmp_path):
    fake = FakeClient(Reply(text=ok_json("hi")))
    CachedLLM(tmp_path, "claude-haiku-5-5", client=fake).complete("decode", SYSTEM, "hello", Answer)
    ((path, method, kwargs),) = fake.calls
    assert (path, method) == ("messages", "parse")
    assert "fallbacks" not in kwargs and "betas" not in kwargs
    assert kwargs["output_config"] == {"effort": "low"} and kwargs["max_tokens"] == 16000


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


def test_real_sdk_refusal(tmp_path, real_sdk):
    stop_details = {"type": "refusal", "category": "cyber", "explanation": None}
    client, _ = real_sdk(_message([], stop_reason="refusal", stop_details=stop_details))
    result = CachedLLM(tmp_path, MODEL, client=client).complete("judge", SYSTEM, "hello", Answer)
    assert (result.status, result.text, result.model_served) == ("refused", None, MODEL)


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
    assert (result.status, result.text) == ("invalid", None)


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


def test_default_llm_uses_the_bench_cache_and_sonnet_by_default(tmp_path, monkeypatch):
    monkeypatch.delenv("DIR3_LLM_MODEL", raising=False)
    monkeypatch.delenv("DIR3_LLM_CACHE", raising=False)
    monkeypatch.chdir(tmp_path)
    llm = default_llm(live=False)
    assert llm.model == "claude-sonnet-5-5" and llm.client is None
    assert llm.cache_dir == Path(__file__).resolve().parents[1] / "cache" / "llm"


def test_default_llm_treats_empty_variables_as_unset(monkeypatch):
    monkeypatch.setenv("DIR3_LLM_MODEL", "")
    monkeypatch.setenv("DIR3_LLM_CACHE", "")
    llm = default_llm(live=False)
    assert llm.model == "claude-sonnet-5-5" and llm.cache_dir == llm_client.CACHE_DIR


def test_default_llm_reads_the_environment(tmp_path, monkeypatch):
    monkeypatch.setenv("DIR3_LLM_MODEL", "claude-haiku-5-5")
    monkeypatch.setenv("DIR3_LLM_CACHE", str(tmp_path))
    llm = default_llm(live=False)
    assert (llm.model, llm.cache_dir) == ("claude-haiku-5-5", tmp_path)


def test_default_llm_live_builds_an_sdk_client(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    llm = default_llm(live=True)
    try:
        assert isinstance(llm.client, anthropic.Anthropic)
    finally:
        llm.client.close()


def test_describe_error_names_the_class_status_and_message_without_secrets(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", SECRET)
    body = {"type": "error", "error": {"type": "invalid_request_error", "message": f"bad key {SECRET}"}}
    err = anthropic.BadRequestError(f"Error code: 400 - bad\nfield {SECRET}", response=_response(400, body), body=body)
    line = describe_error(err)
    assert line.startswith("BadRequestError") and "400" in line and "bad field" in line
    assert SECRET not in line and "\n" not in line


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
    assert (result.input_tokens, result.output_tokens) == (0, 0)
