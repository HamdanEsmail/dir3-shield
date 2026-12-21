"""The common guard interface: Verdict, Guard and GuardUnavailable.

This module must stay free of torch and transformers, so commands that only
read results can import it in an environment without the model dependencies.
"""

import os
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal, Protocol

SECRET_ENV_VARS = ("HF_TOKEN", "ANTHROPIC_API_KEY")
MAX_REASON_CHARS = 300


@dataclass(frozen=True)
class Verdict:
    """A guard's answer for one text."""

    score: float | None  # P(attack) in [0, 1]; None unless status == "ok"
    status: Literal["ok", "refused", "invalid", "error"]
    detail: str = ""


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

        The value of `secret` and of every variable in SECRET_ENV_VARS is replaced
        by '<redacted>', and the reason is cut to MAX_REASON_CHARS characters.
        """
        innermost = _innermost_cause(err)
        reason = f"{type(err).__name__}: {err}"
        if innermost is not err:
            reason = f"{type(innermost).__name__}: {innermost}; reported as {reason}"
        reason = " ".join(reason.split())
        for value in (secret, *(os.environ.get(var) for var in SECRET_ENV_VARS)):
            if value:
                reason = reason.replace(value, "<redacted>")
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
