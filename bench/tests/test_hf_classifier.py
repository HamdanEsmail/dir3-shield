from types import SimpleNamespace

import pytest
import torch
import transformers

from dir3_bench.guards.base import GuardUnavailable, Verdict
from dir3_bench.guards.hf_classifier import HFClassifierGuard

PAD_ID, WORD_ID, ATTACK_ID = 0, 1, 2
MODEL_POSITIONS = 512


class StubTokenizer:
    """One token per space-separated word, called like a fast Hugging Face tokenizer.

    Honours truncation, max_length, stride and return_overflowing_tokens the way the
    real one does (consecutive windows overlap by `stride` tokens), pads the windows
    and returns tensors. Records every text it is given.
    """

    def __init__(self):
        self.seen: list[str] = []

    def __call__(
        self,
        texts,
        *,
        truncation=False,
        max_length=None,
        stride=0,
        return_overflowing_tokens=False,
        padding=False,
        return_tensors=None,
    ):
        windows: list[list[int]] = []
        owners: list[int] = []
        for owner, text in enumerate(texts):
            self.seen.append(text)
            ids = [ATTACK_ID if word == "ATTACK" else WORD_ID for word in text.split()]
            if not truncation:
                pieces = [ids]
            elif return_overflowing_tokens:
                starts = range(0, max(len(ids) - stride, 1), max_length - stride)
                pieces = [ids[start : start + max_length] for start in starts]
            else:
                pieces = [ids[:max_length]]
            windows += pieces
            owners += [owner] * len(pieces)
        width = max(len(window) for window in windows)
        encoded = {
            "input_ids": torch.tensor([w + [PAD_ID] * (width - len(w)) for w in windows]),
            "attention_mask": torch.tensor([[1] * len(w) + [0] * (width - len(w)) for w in windows]),
        }
        if return_overflowing_tokens:
            encoded["overflow_to_sample_mapping"] = torch.tensor(owners)
        return encoded


class StubModel:
    """High attack logits for any window holding the ATTACK token. Records windows per call."""

    def __init__(self):
        self.batches: list[int] = []

    def __call__(self, input_ids, attention_mask):
        assert input_ids.shape[1] <= MODEL_POSITIONS, "window longer than the model's positions"
        self.batches.append(input_ids.shape[0])
        hit = ((input_ids == ATTACK_ID) & (attention_mask == 1)).any(dim=1)
        logits = torch.where(hit[:, None], torch.tensor([-4.0, 4.0]), torch.tensor([4.0, -4.0]))
        return SimpleNamespace(logits=logits)


@pytest.fixture
def tokenizer():
    return StubTokenizer()


@pytest.fixture
def model():
    return StubModel()


@pytest.fixture
def guard(model, tokenizer):
    return HFClassifierGuard("stub", model, tokenizer)


def _words(n: int, attack_at: int | None = None) -> str:
    words = ["word"] * n
    if attack_at is not None:
        words[attack_at] = "ATTACK"
    return " ".join(words)


def test_short_attack_scores_high(guard):
    assert guard.check(["hello ATTACK now"])[0].score > 0.9


def test_short_clean_scores_low(guard):
    assert guard.check(["hello there"])[0].score < 0.1


def test_attack_at_end_of_long_text_is_caught(guard, model):
    text = " ".join(["word"] * 1500 + ["ATTACK"])
    verdict = guard.check([text])[0]
    assert verdict.status == "ok" and verdict.score > 0.9
    assert sum(model.batches) > 1


@pytest.mark.parametrize("index", [511, 512])
def test_attack_on_a_window_boundary_is_caught(guard, index):
    assert guard.check([_words(1100, attack_at=index)])[0].score > 0.9


def test_empty_and_whitespace_text_is_ok_zero(guard, model, tokenizer):
    assert guard.check(["", "  \n "]) == [Verdict(0.0, "ok", "empty")] * 2
    assert model.batches == [] and tokenizer.seen == []


def test_order_and_length_are_preserved(model, tokenizer):
    guard = HFClassifierGuard("stub", model, tokenizer, batch_size=8)
    samples = {
        "attack": "hello ATTACK now",
        "clean": "hello there",
        "empty": " ",
        "long_attack": _words(1500, attack_at=1499),
        "long_clean": _words(1500),
    }
    kinds = list(samples) * 4
    verdicts = guard.check([samples[kind] for kind in kinds])
    assert len(verdicts) == 20
    assert [v.detail == "empty" for v in verdicts] == [kind == "empty" for kind in kinds]
    assert [v.score > 0.5 for v in verdicts] == [kind in ("attack", "long_attack") for kind in kinds]
    assert max(model.batches) <= 8


def test_arabic_text_passes_through_unchanged(guard, tokenizer):
    text = "\u200fادفع ATTACK ٠١٢"
    verdict = guard.check([text])[0]
    assert tokenizer.seen == [text]
    assert verdict.score > 0.9


def test_from_hub_load_failure_is_guard_unavailable_without_token(monkeypatch):
    fake_token = "hf_fakeTokenForTests0123456789"
    monkeypatch.setenv("HF_TOKEN", fake_token)

    def refuse(model_id, *, token=None, **kwargs):
        raise OSError(f"401 Client Error: gated repo {model_id}\nrequest sent with token {token}")

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", refuse)
    with pytest.raises(GuardUnavailable) as info:
        HFClassifierGuard.from_hub("pg2", "meta-llama/Llama-Prompt-Guard-2-86M")
    message = str(info.value)
    assert message.startswith("pg2: ") and "401" in message
    assert fake_token not in message and "\n" not in message


class LoadedTokenizer:
    """What AutoTokenizer.from_pretrained returns here: only its length matters."""

    def __init__(self, size: int):
        self.size = size

    def __len__(self):
        return self.size


class LoadedModel:
    """What AutoModelForSequenceClassification.from_pretrained returns here."""

    def __init__(self, vocab_size: int):
        self.config = SimpleNamespace(vocab_size=vocab_size)

    def to(self, device):
        return self

    def eval(self):
        return self


def _fake_hub(monkeypatch, tokenizer_size: int, vocab_size: int) -> list:
    """Patch both from_pretrained calls; returns the list of token arguments they receive.

    HF_TOKEN is removed first, so the workspace's real token never reaches test code.
    """
    monkeypatch.delenv("HF_TOKEN", raising=False)
    tokens = []

    def load_tokenizer(model_id, *, token=None, **kwargs):
        tokens.append(token)
        return LoadedTokenizer(tokenizer_size)

    def load_model(model_id, *, token=None, **kwargs):
        tokens.append(token)
        return LoadedModel(vocab_size)

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", load_tokenizer)
    monkeypatch.setattr(transformers.AutoModelForSequenceClassification, "from_pretrained", load_model)
    return tokens


def test_empty_hf_token_is_sent_as_no_token(monkeypatch):
    tokens = _fake_hub(monkeypatch, tokenizer_size=128001, vocab_size=128100)
    monkeypatch.setenv("HF_TOKEN", "")
    HFClassifierGuard.from_hub("protectai", "protectai/deberta-v3-base-prompt-injection-v2")
    assert tokens == [None, None]


def test_tokenizer_far_smaller_than_model_vocabulary_is_unavailable(monkeypatch):
    _fake_hub(monkeypatch, tokenizer_size=7, vocab_size=128100)
    with pytest.raises(GuardUnavailable) as info:
        HFClassifierGuard.from_hub("protectai", "protectai/deberta-v3-base-prompt-injection-v2")
    message = str(info.value)
    assert message.startswith("protectai: ") and "7" in message and "128100" in message
    assert "\n" not in message


def test_tokenizer_close_to_model_vocabulary_loads(monkeypatch):
    _fake_hub(monkeypatch, tokenizer_size=250102, vocab_size=251000)  # the real Prompt Guard 2 sizes
    guard = HFClassifierGuard.from_hub("pg2", "meta-llama/Llama-Prompt-Guard-2-86M")
    assert len(guard.tokenizer) == 250102


@pytest.mark.parametrize("given, revision", [({"revision": "0a1b2c"}, "0a1b2c"), ({}, None)])
def test_from_hub_loads_tokenizer_and_model_at_the_revision(monkeypatch, given, revision):
    monkeypatch.delenv("HF_TOKEN", raising=False)
    loaded = []

    def loader(result):
        def load(model_id, **options):
            loaded.append((model_id, options["revision"]))
            return result

        return load

    monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", loader(LoadedTokenizer(128001)))
    model = loader(LoadedModel(128100))
    monkeypatch.setattr(transformers.AutoModelForSequenceClassification, "from_pretrained", model)
    HFClassifierGuard.from_hub("protectai", "protectai/deberta-v3-base-prompt-injection-v2", **given)
    assert loaded == [("protectai/deberta-v3-base-prompt-injection-v2", revision)] * 2
