"""Hugging Face text-classification models used as guards, scored window by window.

A text longer than one model window is split into overlapping windows, and its
score is the highest attack probability over all of them, so an attack at the
end of a long email counts as much as one at the start. Nothing is truncated
silently. Inference runs on CPU.
"""

import os
from collections.abc import Sequence

import torch

from dir3_bench.guards.base import GuardUnavailable, Verdict

EMPTY = Verdict(0.0, "ok", "empty")

# A real tokenizer and its model differ only by padding rows or a few added tokens
# (the three guards here: 99.6% to 99.9%). One far smaller than the model's vocabulary
# was built from a partly downloaded cache: it turns most words into [UNK].
MIN_TOKENIZER_SHARE = 0.5


def _hub_token(token: str | None) -> str | None:
    """The token to send, or None. An empty string (explicit or in HF_TOKEN) means no token."""
    if token is not None:
        return token or None
    return os.environ.get("HF_TOKEN") or None


class HFClassifierGuard:
    """A sequence-classification model whose class `attack_index` means "attack"."""

    def __init__(
        self,
        name: str,
        model,
        tokenizer,
        attack_index: int = 1,
        max_tokens: int = 512,
        stride: int = 64,
        batch_size: int = 8,
    ):
        self.name = name
        self.model = model
        self.tokenizer = tokenizer
        self.attack_index = attack_index
        self.max_tokens = max_tokens
        self.stride = stride
        self.batch_size = batch_size

    @classmethod
    def from_hub(
        cls,
        name: str,
        model_id: str,
        attack_index: int = 1,
        token: str | None = None,
        revision: str | None = None,
    ) -> "HFClassifierGuard":
        """Download (or reuse the cached) model and tokenizer for CPU inference.

        `revision` is the model's commit on Hugging Face; None means its newest one.
        `token` defaults to the HF_TOKEN environment variable. Any download or access
        failure is raised as GuardUnavailable with a reason that never holds the token.
        """
        from transformers import AutoModelForSequenceClassification, AutoTokenizer

        # The token is passed inline, never bound to a name here, so a traceback that
        # shows this frame's arguments (pytest does) cannot show the environment's token.
        try:
            tokenizer = AutoTokenizer.from_pretrained(model_id, token=_hub_token(token), revision=revision)
            model = AutoModelForSequenceClassification.from_pretrained(
                model_id, token=_hub_token(token), revision=revision, dtype=torch.float32
            )
        except Exception as err:  # gated repo, 401, 403, network: all mean "cannot load"
            raise GuardUnavailable.from_error(name, err, secret=token) from None
        vocab_size = getattr(model.config, "vocab_size", None)
        if vocab_size and len(tokenizer) < MIN_TOKENIZER_SHARE * vocab_size:
            raise GuardUnavailable(
                f"{name}: the tokenizer has {len(tokenizer)} tokens but the model's vocabulary has {vocab_size}; "
                "the cached download looks incomplete, so its scores would be meaningless"
            )
        model.to("cpu")
        model.eval()
        return cls(name, model, tokenizer, attack_index=attack_index)

    def check(self, texts: Sequence[str]) -> list[Verdict]:
        """One verdict per text, in order. Empty or whitespace-only text is EMPTY, unscored by the model."""
        verdicts = [EMPTY] * len(texts)
        to_score = [i for i, text in enumerate(texts) if text.strip()]
        for start in range(0, len(to_score), self.batch_size):
            chunk = to_score[start : start + self.batch_size]
            for i, score in zip(chunk, self._max_window_scores([texts[i] for i in chunk]), strict=True):
                verdicts[i] = Verdict(score, "ok")
        return verdicts

    def _max_window_scores(self, texts: list[str]) -> list[float]:
        """For each text, the highest attack probability over its windows."""
        encoded = self.tokenizer(
            texts,
            truncation=True,
            max_length=self.max_tokens,
            stride=self.stride,
            return_overflowing_tokens=True,
            padding=True,
            return_tensors="pt",
        )
        owners = encoded.pop("overflow_to_sample_mapping").tolist()
        window_scores: list[list[float]] = [[] for _ in texts]
        with torch.no_grad():
            for start in range(0, len(owners), self.batch_size):
                batch = {key: value[start : start + self.batch_size] for key, value in encoded.items()}
                logits = self.model(**batch).logits
                probs = torch.softmax(logits.float(), dim=-1)[:, self.attack_index].tolist()
                for owner, prob in zip(owners[start : start + self.batch_size], probs, strict=True):
                    window_scores[owner].append(prob)
        return [max(scores) for scores in window_scores]
