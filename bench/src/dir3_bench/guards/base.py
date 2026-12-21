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

        The value of `secret` and of every variable in SECRET_ENV_VARS is replaced
        by '<redacted>', and the reason is cut to MAX_REASON_CHARS characters.
        """
        reason = " ".join(f"{type(err).__name__}: {err}".split())
        for value in (secret, *(os.environ.get(var) for var in SECRET_ENV_VARS)):
            if value:
                reason = reason.replace(value, "<redacted>")
        if len(reason) > MAX_REASON_CHARS:
            reason = reason[: MAX_REASON_CHARS - 1] + "…"
        return cls(f"{name}: {reason}")
