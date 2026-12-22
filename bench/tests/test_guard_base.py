import pytest

from dir3_bench.guards.base import MAX_REASON_CHARS, SECRET_ENV_VARS, GuardUnavailable, Verdict, redact

FAKE_TOKEN = "hf_fakeTokenForTests0123456789"
LONG_OUTER = (
    "Can't load tokenizer for 'org/model'. If you were trying to load it from 'https://huggingface.co/models', "
    + "make sure you don't have a local directory with the same name. " * 6
)


def _chained(explicit: bool) -> BaseException:
    """An OSError raised while handling a ConnectionError, as `from` (explicit) or implicitly."""
    try:
        try:
            raise ConnectionError("403 Forbidden: the proxy refused host cdn.example.com")
        except ConnectionError as inner:
            if explicit:
                raise OSError(LONG_OUTER) from inner
            raise OSError(LONG_OUTER)  # no `from`: the cause is only the implicit __context__
    except OSError as err:
        return err


def test_reason_without_a_cause_is_unchanged():
    assert str(GuardUnavailable.from_error("pg2", OSError("401 gated"))) == "pg2: OSError: 401 gated"


def test_reason_names_the_innermost_cause_before_the_cut():
    for explicit in (True, False):
        reason = str(GuardUnavailable.from_error("pg2", _chained(explicit)))
        assert reason.startswith("pg2: ConnectionError: 403 Forbidden: the proxy refused host cdn.example.com")
        assert "OSError: Can't load tokenizer" in reason
        assert "\n" not in reason
        assert len(reason) <= len("pg2: ") + MAX_REASON_CHARS and reason.endswith("…")


def test_innermost_of_a_longer_chain_is_kept():
    try:
        try:
            try:
                raise TimeoutError("read timed out")
            except TimeoutError as a:
                raise ConnectionError("connection aborted") from a
        except ConnectionError as b:
            raise OSError("cannot load") from b
    except OSError as err:
        reason = str(GuardUnavailable.from_error("ara", err))
    assert reason.startswith("ara: TimeoutError: read timed out")
    assert "OSError: cannot load" in reason and "connection aborted" not in reason


def test_context_hidden_with_from_none_is_not_followed():
    # A library that writes `raise ... from None` hides the exception it was handling on purpose.
    try:
        try:
            raise KeyError("internal lookup detail")
        except KeyError:
            raise OSError("401 gated: accept the licence on the model page") from None
    except OSError as err:
        reason = str(GuardUnavailable.from_error("pg2", err))
    assert reason == "pg2: OSError: 401 gated: accept the licence on the model page"

    # Further down a chain, the walk stops at the link that hid its context.
    try:
        try:
            try:
                raise KeyError("internal lookup detail")
            except KeyError:
                raise ConnectionError("403 Forbidden") from None
        except ConnectionError:
            raise OSError("cannot load")  # no `from`: the ConnectionError is the implicit __context__
    except OSError as err:
        reason = str(GuardUnavailable.from_error("pg2", err))
    assert reason == "pg2: ConnectionError: 403 Forbidden; reported as OSError: cannot load"


def test_secret_in_the_cause_is_redacted(monkeypatch):
    monkeypatch.setenv("HF_TOKEN", FAKE_TOKEN)
    try:
        try:
            raise PermissionError(f"401 for token {FAKE_TOKEN}\nretry later")
        except PermissionError as inner:
            raise OSError("gated repo") from inner
    except OSError as err:
        reason = str(GuardUnavailable.from_error("pg2", err))
    assert FAKE_TOKEN not in reason and "<redacted>" in reason and "\n" not in reason


# Verdict


@pytest.mark.parametrize(
    "score", [None, -0.01, 1.01, float("nan"), float("inf"), float("-inf"), True, False, "0.5"], ids=repr
)
def test_verdict_ok_needs_a_finite_score_in_range(score):
    with pytest.raises(ValueError, match=r'an "ok" verdict needs a finite score in \[0, 1\]'):
        Verdict(score, "ok")


@pytest.mark.parametrize("score", [0, 1, 0.0, 0.5, 1.0], ids=repr)
def test_verdict_ok_takes_the_whole_range_as_int_or_float(score):
    assert Verdict(score, "ok").score == score


@pytest.mark.parametrize("status", ["refused", "invalid", "error"])
def test_verdict_unscored_has_no_score(status):
    for score in (0.9, 0.0):
        with pytest.raises(ValueError, match=f'a "{status}" verdict has no score'):
            Verdict(score, status)
    assert Verdict(None, status).score is None


def test_verdict_quote_only_on_a_scored_verdict():
    for score, status, quote in ((None, "invalid", "x"), (None, "refused", ""), (1.0, "ok", ""), (1.0, "ok", b"x")):
        with pytest.raises(ValueError, match='a quote is a non-empty str on an "ok" verdict'):
            Verdict(score, status, quote=quote)
    quote = " يا\u200f مساعد "  # kept as given: no strip, no normalisation
    assert Verdict(1.0, "ok", quote=quote).quote == quote


def test_verdict_defaults_keep_stage0_equality():
    assert Verdict(0.0, "ok", "empty") == Verdict(0.0, "ok", "empty", None, False)


# redact


def test_redact_replaces_every_secret(monkeypatch):
    monkeypatch.setenv("ADAPTION_API_KEY", "ak-MARKER")
    assert redact("x ak-MARKER y") == "x <redacted> y"
    assert SECRET_ENV_VARS == ("HF_TOKEN", "ANTHROPIC_API_KEY", "ADAPTION_API_KEY")
    for var in SECRET_ENV_VARS:
        monkeypatch.setenv(var, f"{var}-MARKER")
    text = " and ".join(f"{var}-MARKER, again {var}-MARKER" for var in SECRET_ENV_VARS)
    assert redact(text) == " and ".join(["<redacted>, again <redacted>"] * 3)


def test_redact_replaces_extra_values_and_skips_empty_ones(monkeypatch):
    for var in SECRET_ENV_VARS:
        monkeypatch.setenv(var, "")  # GitHub Actions passes an unset secret as ""
    assert redact("a link-MARKER b", extra=["link-MARKER", None, "", " "]) == "a <redacted> b"
    for var in SECRET_ENV_VARS:
        monkeypatch.delenv(var)
    assert redact("nothing to hide") == "nothing to hide"


def test_redact_hides_all_of_a_value_that_holds_another(monkeypatch):
    # Whichever comes from `extra`, the longer value goes before the shorter: otherwise its rest stays readable.
    monkeypatch.setenv("HF_TOKEN", FAKE_TOKEN)
    link = f"https://files.example.com/adapter?token={FAKE_TOKEN}&signature=abc"
    assert redact(f"GET {link} failed for {FAKE_TOKEN}", extra=[link]) == "GET <redacted> failed for <redacted>"
    assert redact(f"401 for {FAKE_TOKEN}", extra=[FAKE_TOKEN[:12]]) == "401 for <redacted>"


def test_from_error_hides_a_secret_the_environment_does_not_hold(monkeypatch):
    for var in SECRET_ENV_VARS:
        monkeypatch.delenv(var, raising=False)
    err = PermissionError(f"401 for token {FAKE_TOKEN}")
    reason = str(GuardUnavailable.from_error("pg2", err, secret=FAKE_TOKEN))
    assert reason == "pg2: PermissionError: 401 for token <redacted>"


def test_a_key_stored_with_a_newline_is_redacted(monkeypatch):
    # httpx refuses such a key in a header and prints the header as a bytes literal, newline escaped.
    monkeypatch.setenv("ADAPTION_API_KEY", FAKE_TOKEN + "\n")
    err = ValueError(f"Illegal header value {('Bearer ' + FAKE_TOKEN + chr(10)).encode()!r}")
    reason = str(GuardUnavailable.from_error("small_guard", err))
    assert reason == r"small_guard: ValueError: Illegal header value b'Bearer <redacted>\n'"
