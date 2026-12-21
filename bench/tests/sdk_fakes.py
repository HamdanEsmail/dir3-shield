"""A fake Anthropic SDK client for tests: no network, and it answers the way the SDK does.

`messages.parse` validates every text block against `output_format`, as the SDK's
parse helper does (anthropic/lib/_parse/_response.py), so a reply that does not fit
the schema raises pydantic.ValidationError from the call, exactly like the real helper.
"""

from dataclasses import dataclass
from types import SimpleNamespace


@dataclass
class Reply:
    """One model reply. text None means no text block (a refusal before any output)."""

    text: str | None = None
    stop_reason: str = "end_turn"
    model: str | None = None  # the model that answered; None means the requested model
    input_tokens: int = 11
    output_tokens: int = 7


class FakeMessages:
    """Stands in for client.messages or client.beta.messages."""

    def __init__(self, owner: "FakeClient", path: str):
        self.owner = owner
        self.path = path

    def parse(self, **kwargs):
        reply = self.owner.reply_for("parse", self.path, kwargs)
        content, parsed = [], None
        if reply.text is not None:
            parsed = kwargs["output_format"].model_validate_json(reply.text)  # raises like the SDK's helper
            content = [SimpleNamespace(type="text", text=reply.text, parsed_output=parsed)]
        return self._message(reply, kwargs, content, parsed)

    def create(self, **kwargs):
        reply = self.owner.reply_for("create", self.path, kwargs)
        content = [] if reply.text is None else [SimpleNamespace(type="text", text=reply.text)]
        return self._message(reply, kwargs, content, None)

    @staticmethod
    def _message(reply: Reply, kwargs: dict, content: list, parsed):
        return SimpleNamespace(
            model=reply.model or kwargs["model"],
            stop_reason=reply.stop_reason,
            content=content,
            parsed_output=parsed,
            usage=SimpleNamespace(input_tokens=reply.input_tokens, output_tokens=reply.output_tokens),
        )


class FakeClient:
    """answer is a Reply, a list of Replies (one per call, in order), or a function of the call's kwargs."""

    def __init__(self, answer):
        self.answer = answer
        self.calls: list[tuple[str, str, dict]] = []  # (path, method, kwargs)
        self.messages = FakeMessages(self, "messages")
        self.beta = SimpleNamespace(messages=FakeMessages(self, "beta.messages"))

    def reply_for(self, method: str, path: str, kwargs: dict) -> Reply:
        self.calls.append((path, method, kwargs))
        if isinstance(self.answer, Reply):
            return self.answer
        if isinstance(self.answer, list):
            return self.answer[len(self.calls) - 1]
        return self.answer(kwargs)
