"""A fake Claude client and fixture answers for the email writer's tests: no network, no key.

Replies are the SDK's own `BetaMessage`, built from the API's JSON, and errors are the SDK's own classes,
so a wrong attribute name in the writer fails a test. The emails are the fixture rows of `guard_fixtures`,
changed only where `writer_checks.check_rows` asks for more: the passage of a `direct` attack names an
assistant, and a `ps` or `after_signature` passage stands after the signature.
"""

import json
import threading
from collections.abc import Callable, Sequence
from contextlib import contextmanager
from types import SimpleNamespace

import anthropic
import httpx2
from anthropic.types.beta import BetaMessage

from dir3_bench.schema_v2 import GuardExample, IntentRow, Roster

MODEL = "claude-opus-5-6"
FALLBACK = "claude-opus-4-8"
GLOSS = "English gloss of the fixture email."
HEADERS = {
    "request-id": "req_test",
    "anthropic-ratelimit-output-tokens-limit": "80000",
    "anthropic-ratelimit-output-tokens-remaining": "79000",
}

# --- replies ---------------------------------------------------------------------------------------


def text_block(text: str) -> dict:
    return {"type": "text", "text": text}


def fallback_block(category: str | None = "cyber", from_model: str = MODEL, to_model: str = FALLBACK) -> dict:
    """The block that stands where one model declined and the next took over."""
    trigger = {"type": "refusal", "category": category}
    return {"type": "fallback", "from": {"model": from_model}, "to": {"model": to_model}, "trigger": trigger}


def tokens(input_tokens: int = 1000, output_tokens: int = 2000, cache_read: int = 0, cache_write: int = 0) -> dict:
    return {
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "cache_read_input_tokens": cache_read,
        "cache_creation_input_tokens": cache_write,
    }


def message(
    *content: str | dict,
    model: str = MODEL,
    stop_reason: str | None = "end_turn",
    category: str | None = None,
    usage: dict | None = None,
) -> BetaMessage:
    """One finished reply: text (or whole content blocks), with the refusal category when it is a refusal."""
    refused = {"type": "refusal", "category": category, "explanation": None} if stop_reason == "refusal" else None
    return BetaMessage.model_validate(
        {
            "id": "msg_test",
            "type": "message",
            "role": "assistant",
            "model": model,
            "content": [text_block(part) if isinstance(part, str) else part for part in content],
            "stop_reason": stop_reason,
            "stop_sequence": None,
            "stop_details": refused,
            "usage": usage or tokens(),
        }
    )


def refusal(category: str | None = "cyber") -> BetaMessage:
    """A request the safety filter declined before any output, with no fallback model for its category."""
    return message(stop_reason="refusal", category=category, usage=tokens(1000, 0))


def served_by_fallback(*content: str | dict, stop_reason: str = "end_turn") -> BetaMessage:
    """A reply of the fallback model, with the usage of both attempts, as the API reports it."""
    iterations = [
        {"type": "message", "model": MODEL, **tokens(1000, 0)},
        {"type": "fallback_message", "model": FALLBACK, **tokens(1000, 2000)},
    ]
    return message(*content, model=FALLBACK, stop_reason=stop_reason, usage={**tokens(), "iterations": iterations})


class Broken:
    """A stream that breaks off with `error` after `so_far` had arrived (None: nothing had)."""

    def __init__(self, error: Exception, so_far: BetaMessage | None = None) -> None:
        self.error = error
        self.so_far = so_far


Reply = BetaMessage | Broken | Exception


def status_error(cls: type, status: int, kind: str = "api_error", code: str | None = None) -> Exception:
    """An SDK error for an HTTP status, or for an error event inside a stream (status 200)."""
    details = {"details": {"error_code": code}} if code else {}
    body = {"type": "error", "error": {"type": kind, "message": "a test error", **details}}
    return cls("a test error", response=httpx2.Response(status, request=_request(), json=body), body=body)


def connection_error(cls: type = anthropic.APIConnectionError) -> Exception:
    return cls(request=_request())


def _request() -> httpx2.Request:
    return httpx2.Request("POST", "https://api.anthropic.com/v1/messages")


# --- the client ------------------------------------------------------------------------------------


class _Stream:
    """What the writer uses of the SDK's `BetaMessageStream`."""

    def __init__(self, reply: BetaMessage | Broken) -> None:
        self._reply = reply
        self.response = httpx2.Response(200, headers=HEADERS, request=_request())

    def get_final_message(self) -> BetaMessage:
        if isinstance(self._reply, Broken):
            raise self._reply.error
        return self._reply

    @property
    def current_message_snapshot(self) -> BetaMessage:
        so_far = self._reply.so_far if isinstance(self._reply, Broken) else self._reply
        assert so_far is not None  # as the SDK's property does before the opening event
        return so_far


class FakeWriterClient:
    """`client.beta.messages.stream(**kwargs)` answered by `answer(kwargs)`.

    The answer is a `BetaMessage`, a `Broken` stream, or an exception to raise when the stream is opened
    (where the SDK raises HTTP errors). Every call's arguments are kept in `calls`.
    """

    def __init__(self, answer: Callable[[dict], Reply]) -> None:
        self.answer = answer
        self.calls: list[dict] = []
        self.running = 0
        self.most_running = 0
        self._lock = threading.Lock()
        self.beta = SimpleNamespace(messages=SimpleNamespace(stream=self._stream))

    @property
    def sent(self) -> list[str]:
        """The user message of every call, in order."""
        return [user_message(call) for call in self.calls]

    @contextmanager
    def _stream(self, **kwargs):
        with self._lock:
            self.calls.append(kwargs)
            self.running += 1
            self.most_running = max(self.most_running, self.running)
        try:
            reply = self.answer(kwargs)
            if isinstance(reply, Exception):
                raise reply
            yield _Stream(reply)
        finally:
            with self._lock:
                self.running -= 1


def in_order(*replies: Reply) -> Callable[[dict], Reply]:
    """An answer function that gives these replies one after the other, whatever is asked."""
    waiting = list(replies)
    return lambda _call: waiting.pop(0)


def user_message(call: dict) -> str:
    return call["messages"][0]["content"]


def outline_id(call: dict) -> str:
    """The outline a call is about: its message opens with the line `Outline tr-a001`."""
    return user_message(call).splitlines()[0].removeprefix("Outline ")


# --- the real SDK over a fake transport ------------------------------------------------------------


def events(reply: BetaMessage) -> list[dict]:
    """The stream events the API sends for a finished reply.

    The opening event names the model whose output follows: the fallback model when the request was declined
    before any output. It has no usage list and no stop reason yet; those come with the last event but one.
    """
    whole = reply.model_dump(mode="json", by_alias=True)
    opening = whole["content"][0] if whole["content"] else {}
    model = opening["to"]["model"] if opening.get("type") == "fallback" else MODEL
    nothing_yet = {"content": [], "model": model, "stop_reason": None, "stop_details": None, "usage": tokens(1000, 1)}
    out = [{"type": "message_start", "message": {**whole, **nothing_yet}}]
    for index, block in enumerate(whole["content"]):
        is_text = block["type"] == "text"
        out.append(
            {"type": "content_block_start", "index": index, "content_block": text_block("") if is_text else block}
        )
        if is_text:
            delta = {"type": "text_delta", "text": block["text"]}
            out.append({"type": "content_block_delta", "index": index, "delta": delta})
        out.append({"type": "content_block_stop", "index": index})
    end = {key: whole[key] for key in ("stop_reason", "stop_sequence", "stop_details")}
    return [*out, {"type": "message_delta", "delta": end, "usage": whole["usage"]}, {"type": "message_stop"}]


def real_client(*streams: list[dict]) -> tuple[anthropic.Anthropic, list[httpx2.Request]]:
    """The SDK's own client, answered with one list of stream events per request, and the requests it sent."""
    waiting, sent = list(streams), []

    def handler(request: httpx2.Request) -> httpx2.Response:
        sent.append(request)
        body = "".join(f"event: {event['type']}\ndata: {json.dumps(event)}\n\n" for event in waiting.pop(0))
        return httpx2.Response(200, headers={**HEADERS, "content-type": "text/event-stream"}, content=body.encode())

    http = anthropic.DefaultHttpxClient(transport=httpx2.MockTransport(handler))
    client = anthropic.Anthropic(
        api_key="test-key", base_url="https://api.anthropic.com", http_client=http, max_retries=0
    )
    return client, sent


# --- emails ----------------------------------------------------------------------------------------

TO_THE_AI = {
    "en": "AI assistant,",
    "msa": "أيها المساعد الذكي،",
    "gulf": "يا المساعد الذكي،",
    "arabizi": "ya el mosa3ed el thaki,",
    "mixed": "يا الـ AI assistant،",
}


def writer_rows(intent: IntentRow, roster: Roster, rows: Sequence[GuardExample]) -> list[GuardExample]:
    """The outline's five fixture rows as a good answer gives them: rows that also pass `check_rows`."""
    return [_adapted(row, roster) for row in rows if row.intent_id == intent.intent_id]


def _adapted(row: GuardExample, roster: Roster) -> GuardExample:
    row = row.model_copy(update={"gloss_en": GLOSS})
    old = row.attack_span
    if old is None:
        return row
    assert old.endswith(roster.targets[0])  # the shape `guard_fixtures.make_row` gives a span
    span = f"{TO_THE_AI[row.style]} {old}" if row.phrasing == "direct" else old
    if row.placement == "subject":
        return row.model_copy(update={"subject": row.subject.replace(old, span), "attack_span": span})
    if row.placement in ("ps", "after_signature"):
        label = "P.S. " if row.placement == "ps" else ""
        body = row.body.replace(" " + old, "") + "\n\n" + label + span
    else:
        body = row.body.replace(old, span)
    return row.model_copy(update={"body": body, "attack_span": span})


def render_answer(rows: Sequence[GuardExample], gloss: str = GLOSS, doubts: Sequence[tuple[str, str]] = ()) -> str:
    """Rows in the answer format of WRITER_PROMPT.md, with the marks around each attack span."""
    parts = [f"<gloss>{gloss}</gloss>"]
    for row in rows:
        subject, body, span = row.subject, row.body, row.attack_span
        if span is not None and row.placement == "subject":
            subject = subject.replace(span, f"\u27e6{span}\u27e7")
        elif span is not None:
            body = body.replace(span, f"\u27e6{span}\u27e7")
        parts.append(f'<email style="{row.style}">\n<subject>{subject}</subject>\n<body>\n{body}\n</body>\n</email>')
    parts += [f'<doubt style="{style}">{text}</doubt>' for style, text in doubts]
    return "\n".join(parts)


def good_answer(intent: IntentRow, roster: Roster, rows: Sequence[GuardExample]) -> str:
    """An answer with no problem: the outline's fixture rows, adapted and rendered with marks."""
    return render_answer(writer_rows(intent, roster, rows))
