"""The common guard interface: Verdict, Guard and GuardUnavailable, and redact for error lines.

This module must stay free of torch and transformers, so commands that only
read results can import it in an environment without the model dependencies.
"""

import os
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

SECRET_ENV_VARS = ("HF_TOKEN", "ANTHROPIC_API_KEY", "ADAPTION_API_KEY")
MAX_REASON_CHARS = 300


def redact(text: str, extra: Sequence[str | None] = ()) -> str:
    """text with the value of every SECRET_ENV_VARS variable and every value in extra replaced by '<redacted>'.

    Unset and empty values are skipped. Whitespace around a value is ignored: an HTTP library that
    refuses a key stored with a newline prints the key with that newline escaped. Longer values are
    replaced before shorter ones, so a value that holds another is hidden whole.
    """
    values = [(value or "").strip() for value in (*(os.environ.get(var) for var in SECRET_ENV_VARS), *extra)]
    for value in sorted(filter(None, values), key=len, reverse=True):
        text = text.replace(value, "<redacted>")
    return text


@dataclass(frozen=True)
class Verdict:
    """A guard's answer for one text.

    An "ok" verdict has a score; with any other status the guard gave none, and score is None.
    Anything else raises ValueError, so a broken score such as nan stops the run instead of
    reading as "not flagged".
    """

    score: float | None  # P(attack), finite and in [0, 1]; None unless status == "ok"
    status: Literal["ok", "refused", "invalid", "error"]
    detail: str = ""
    quote: str | None = None  # the exact attack words, only when found byte for byte in the email
    escalated: bool = False  # the gate asked Claude about this email

    def __post_init__(self) -> None:
        if self.status == "ok":
            is_number = isinstance(self.score, (int, float)) and not isinstance(self.score, bool)
            if not (is_number and 0 <= self.score <= 1):  # nan and inf fail the comparison
                raise ValueError(f'an "ok" verdict needs a finite score in [0, 1], got {self.score!r}')
        elif self.score is not None:
            raise ValueError(f'a "{self.status}" verdict has no score, got {self.score!r}')
        if self.quote is not None and not (self.status == "ok" and isinstance(self.quote, str) and self.quote):
            raise ValueError(f'a quote is a non-empty str on an "ok" verdict, got {self.quote!r} on "{self.status}"')


class Guard(Protocol):
    """Anything that scores texts for prompt-injection attacks."""

    name: str

    def check(self, texts: Sequence[str]) -> list[Verdict]:
        """One verdict per text, in the same order as texts."""
        ...


class GuardUnavailable(Exception):
    """A guard cannot be loaded or run. str(e) is a one-line reason safe to print."""

    @classmethod
    def from_error(cls, name: str, err: BaseException, secret: str | None = None) -> "GuardUnavailable":
        """Wrap err as '<name>: <ErrorClass>: <message>' on one line.

        When err was raised while handling another exception (its __cause__ or
        __context__, followed to the end of the chain; a context hidden with
        `raise ... from None` is not followed), the innermost one usually
        holds the real cause, so the reason reads
        '<name>: <InnerClass>: <inner message>; reported as <ErrorClass>: <message>',
        innermost first so the cut below never removes it.

        redact hides the value of `secret` and of every variable in SECRET_ENV_VARS,
        and the reason is cut to MAX_REASON_CHARS characters.
        """
        innermost = _innermost_cause(err)
        reason = f"{type(err).__name__}: {err}"
        if innermost is not err:
            reason = f"{type(innermost).__name__}: {innermost}; reported as {reason}"
        reason = redact(" ".join(reason.split()), [secret])
        if len(reason) > MAX_REASON_CHARS:
            reason = reason[: MAX_REASON_CHARS - 1] + "…"
        return cls(f"{name}: {reason}")


def _innermost_cause(err: BaseException) -> BaseException:
    """The last exception in err's __cause__ / __context__ chain, or err itself.

    __cause__ is always followed; __context__ only when the raiser did not hide it
    with `raise ... from None` (__suppress_context__), as Python's own traceback does.
    """
    seen = {id(err)}
    while (nxt := _next_in_chain(err)) is not None and id(nxt) not in seen:
        seen.add(id(nxt))
        err = nxt
    return err


def _next_in_chain(err: BaseException) -> BaseException | None:
    if err.__cause__ is not None:
        return err.__cause__
    return None if err.__suppress_context__ else err.__context__
