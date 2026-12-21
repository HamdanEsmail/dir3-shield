from dir3_bench.guards.base import MAX_REASON_CHARS, GuardUnavailable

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
