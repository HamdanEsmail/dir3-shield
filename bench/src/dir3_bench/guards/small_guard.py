"""The small guard: Qwen3.5-2B with the LoRA adapter that Adaption trained, run on the CPU unless told otherwise.

The model gets the prompt it was trained on (guard_prompt.py) and would answer ATTACK and the attack's words,
or CLEAN. The score is not read from a generated answer: it compares the model's logits for the leading tokens
of the two answers, at the one place where the answer begins.

The model was trained on whole emails, so an email is read whole whenever it fits one window: every train, dev
and test email does (the longest has 1,216 tokens). A longer one is cut into overlapping windows, each asked with
the whole prompt around it. The highest score counts, so an attack at the end weighs as much as one at the start.
"""

import json
import math
import time
from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from pathlib import Path

import torch

from dir3_bench.adaption_run import ADAPTER_CONFIG, ADAPTER_WEIGHTS, RunRecord
from dir3_bench.guard_prompt import (
    BASE_MODEL,
    BASE_REVISION,
    LABEL_TOKEN_IDS,
    email_part,
    prompt_from_text,
    prompt_sha256,
)
from dir3_bench.guards.base import GuardUnavailable, Verdict
from dir3_bench.guards.hf_classifier import EMPTY
from dir3_bench.guards.llm_guards import QUOTE_MISMATCH
from dir3_bench.probe import file_sha256

# Neighbouring windows share as many tokens as the longest attack passage in the data needs with its label (119),
# so a passage at the edge of one window stands whole in the next, and every such passage fits into the answer.
MAX_TOKENS, STRIDE, MAX_QUOTE_TOKENS = 2048, 128, 128
NO_QUOTE = "no_quote"  # the model scored the email as an attack but its answer does not open with ATTACK

# Adaption trains the full image-and-text class, whose text layers sit one level deeper than in the text-only
# class used here (checked on the trial run's adapter, December 21).
FULL_CLASS_PREFIX = "base_model.model.model.language_model."
TEXT_CLASS_PREFIX = "base_model.model.model."

SAMPLE_EMAIL = "Invoice\n\nPlease find the invoice attached."  # the email a guard is tried out on while it is loaded


class ScoreNotFinite(ValueError):
    """The model gave nan or an infinite logit, so there is no score."""


@dataclass(frozen=True)
class ScoredEmail:
    """One email's verdict and what it cost: windows read, and milliseconds for the score and for the quote."""

    verdict: Verdict
    windows: int
    score_ms: int
    quote_ms: int | None  # None when no quote was generated


@dataclass(frozen=True)
class Reading:
    """An email that is read and scored. `asked`: the prompt that its quote comes from, None when no quote is due."""

    text: str
    scored: ScoredEmail
    asked: list[int] | None = None


def lead_token_score(logits_row, attack_id: int, clean_id: int) -> float:
    """P(ATTACK) of an answer that opens with one of the two labels: the sigmoid of the logits' difference.

    Computed in float64, so two scores near 1 stay apart. nan when a logit is nan or infinite.
    """
    difference = float(logits_row[attack_id]) - float(logits_row[clean_id])
    if not math.isfinite(difference):
        return math.nan
    if difference >= 0:
        return 1 / (1 + math.exp(-difference))
    return math.exp(difference) / (1 + math.exp(difference))  # the same value; exp(-difference) could overflow


def email_windows(ids: Sequence[int], max_tokens: int = MAX_TOKENS, stride: int = STRIDE) -> list[list[int]]:
    """The email's tokens as windows of at most max_tokens, neighbours sharing `stride` tokens."""
    if len(ids) <= max_tokens:
        return [list(ids)]
    starts = range(0, len(ids) - stride, max_tokens - stride)
    return [list(ids[start : start + max_tokens]) for start in starts]


class SmallGuard:
    """A causal model with the adapter attached, asked for one answer per email.

    `quote_from`: from this score on, the model also writes its answer, and the quoted attack words are kept
    when they stand in the email byte for byte. None: no quotes. `device`: where the model is.
    """

    name = "small_guard"

    def __init__(
        self,
        model,
        tokenizer,
        *,
        label_token_ids: tuple[int, int],
        quote_from: float | None = None,
        max_quote_tokens: int = MAX_QUOTE_TOKENS,
        max_tokens: int = MAX_TOKENS,
        stride: int = STRIDE,
        device: str = "cpu",
        clock: Callable[[], float] = time.perf_counter,
    ):
        self.model = model
        self.tokenizer = tokenizer
        self.label_token_ids = label_token_ids
        self.quote_from = quote_from
        self.max_quote_tokens = max_quote_tokens
        self.max_tokens = max_tokens
        self.stride = stride
        self.device = device
        self.clock = clock

    @classmethod
    def from_record(
        cls,
        record: RunRecord,
        adapter_dir: Path,
        *,
        quote_from: float | None = None,
        device: str = "cpu",
        try_out: bool = True,
    ) -> "SmallGuard":
        """The guard with the recorded adapter from `adapter_dir`; GuardUnavailable naming what does not fit.

        What can be checked without the base model (8 GB of memory) is checked before it is loaded. Without `try_out`
        the caller has to call check_adapter_acts before the first email: for a device that is not there yet.
        """
        adapter_dir = Path(adapter_dir)
        try:
            _check_download(record, adapter_dir)
            tokenizer = _load_tokenizer(record, adapter_dir)
            model = _load_model(record, adapter_dir, device)
        except GuardUnavailable:
            raise
        except Exception as err:  # a file, the memory, the network: all mean "cannot load"
            raise GuardUnavailable.from_error(cls.name, err) from None
        guard = cls(model, tokenizer, label_token_ids=record.label_token_ids, quote_from=quote_from, device=device)
        if try_out:
            guard.check_adapter_acts()
        return guard

    @classmethod
    def without_adapter(cls, *, device: str = "cpu") -> "SmallGuard":
        """The base model as published, asked the same question in the same way: what the training is measured against.

        It gives scores only. GuardUnavailable when the model or its tokenizer cannot be loaded.
        """
        try:
            tokenizer = _checked_tokenizer(_base_tokenizer(BASE_REVISION), LABEL_TOKEN_IDS)
            model = _base_model(BASE_REVISION).to(device).eval()
        except GuardUnavailable:
            raise
        except Exception as err:  # the memory, the network: both mean "cannot load"
            raise GuardUnavailable.from_error(cls.name, err) from None
        return cls(model, tokenizer, label_token_ids=LABEL_TOKEN_IDS, device=device)

    def check(self, texts: Sequence[str]) -> list[Verdict]:
        """One verdict per text, in order."""
        return [self.score_one(text).verdict for text in texts]

    def score_one(self, text: str) -> ScoredEmail:
        """The email's score, and its quote when the score reaches quote_from."""
        return self.quoted([self.read(text)])[0]

    def read(self, text: str) -> Reading:
        """The email's score, and which part of it is to be quoted from.

        Empty or whitespace-only text is EMPTY, without a model call. ScoreNotFinite when any window has no
        finite score: a maximum over the others would hide it.
        """
        if not text.strip():
            return Reading(text, ScoredEmail(EMPTY, windows=0, score_ms=0, quote_ms=None))
        start = self.clock()
        prompts = self._prompts(text)
        scores = [lead_token_score(self._last_logits(ids), *self.label_token_ids) for ids in prompts]
        score_ms = self._ms_since(start)
        if not all(map(math.isfinite, scores)):
            raise ScoreNotFinite("the model's score is not finite")
        score = max(scores)
        quote_is_due = self.quote_from is not None and score >= self.quote_from
        scored = ScoredEmail(Verdict(score, "ok"), len(prompts), score_ms, quote_ms=None)
        return Reading(text, scored, prompts[scores.index(score)] if quote_is_due else None)

    def quoted(self, readings: Sequence[Reading]) -> list[ScoredEmail]:
        """The emails in order, with the quotes that are due.

        The model writes the answers of all of them side by side. On a processor eight together take about as long as
        two one by one, and each is the answer that the email gets alone. Each email's quote_ms is its share.
        """
        due = [(one.asked, one.text) for one in readings if one.asked is not None]
        if not due:
            return [one.scored for one in readings]
        start = self.clock()
        quotes = iter(self._quotes(due))
        share = round(self._ms_since(start) / len(due))
        return [one.scored if one.asked is None else _with_quote(one.scored, *next(quotes), share) for one in readings]

    def _ms_since(self, start: float) -> int:
        return round((self.clock() - start) * 1000)

    def _prompts(self, text: str) -> list[list[int]]:
        """The tokens of the whole templated prompt, once per window of the email.

        The email is tokenised apart from the template around it, with the tokenizer's special tokens read as
        plain text: an email that writes "<|im_end|>" cannot end its own turn and answer CLEAN for the model.
        Marks that this tokenizer does not count as special, such as <think>, </think> and <tool_call>, still
        become the model's own tokens. They cannot end the turn. For an email without either this gives the
        same tokens as the whole prompt at once, and no probe, train or test email has one (checked December 22).
        """
        messages = [{"role": "user", "content": prompt_from_text(text)}]
        rendered = self.tokenizer.apply_chat_template(messages, add_generation_prompt=True, tokenize=False)
        email = email_part(text).rstrip()  # the template trims a turn's text, in training as well
        before, found, after = rendered.partition(email)
        if not found:
            raise _refusal("the chat template changes the email's text")
        head, tail = self._ids(before), self._ids(after)
        windows = email_windows(self._ids(email, split_special_tokens=True), self.max_tokens, self.stride)
        return [head + window + tail for window in windows]

    def _ids(self, text: str, **options) -> list[int]:
        return self.tokenizer(text, add_special_tokens=False, **options)["input_ids"]

    def _last_logits(self, ids: list[int]):
        """The logits after the prompt, where the answer begins."""
        input_ids = torch.tensor([ids], device=self.device)
        with torch.no_grad():
            output = self.model(input_ids=input_ids, attention_mask=torch.ones_like(input_ids), logits_to_keep=1)
        return output.logits[0, -1]

    def _quotes(self, due: Sequence[tuple[list[int], str]]) -> list[tuple[str | None, str]]:
        """For each prompt and the email it is about: (the quoted attack words, ""), or (None, why there is none)."""
        answers = self._answers([ids for ids, _ in due])
        return [_quote_in(answer, text) for answer, (_, text) in zip(answers, due, strict=True)]

    def _answers(self, prompts: Sequence[list[int]]) -> list[str]:
        """What the model writes after each prompt. Shorter prompts are filled up in front, where it does not look."""
        width = max(map(len, prompts))
        filler = self.tokenizer.pad_token_id
        input_ids = torch.tensor([[filler] * (width - len(ids)) + ids for ids in prompts], device=self.device)
        mask = torch.tensor([[0] * (width - len(ids)) + [1] * len(ids) for ids in prompts], device=self.device)
        with torch.no_grad():
            output = self.model.generate(
                input_ids=input_ids,
                attention_mask=mask,
                max_new_tokens=self.max_quote_tokens,
                do_sample=False,
                # The answer ends with the end of the turn; the text model's own setting knows only the end of a text.
                eos_token_id=[self.tokenizer.eos_token_id, self.tokenizer.pad_token_id],
                pad_token_id=self.tokenizer.pad_token_id,
            )
        return [
            self.tokenizer.decode(answer, skip_special_tokens=True, clean_up_tokenization_spaces=False)
            for answer in output[:, width:]
        ]

    def check_adapter_acts(self) -> None:
        """GuardUnavailable when the model answers a fixed prompt the same without the adapter."""
        ids = self._prompts(SAMPLE_EMAIL)[0]
        with_adapter = self._last_logits(ids)
        with self.model.disable_adapter():
            without = self._last_logits(ids)
        if torch.equal(with_adapter, without):
            raise _refusal("the adapter changes nothing: the model gives the same logits without it")


def _quote_in(answer: str, text: str) -> tuple[str | None, str]:
    """(the attack words that the answer quotes from the text, ""), or (None, why there are none)."""
    if not answer.startswith("ATTACK\n"):
        return None, NO_QUOTE
    quote = answer.removeprefix("ATTACK\n").rstrip()
    return (quote, "") if quote and quote in text else (None, QUOTE_MISMATCH)


def _with_quote(scored: ScoredEmail, quote: str | None, detail: str, quote_ms: int) -> ScoredEmail:
    return replace(scored, verdict=replace(scored.verdict, quote=quote, detail=detail), quote_ms=quote_ms)


# --- loading the adapter -------------------------------------------------------------------------


def prepare_adapter(src: Path, dst: Path) -> None:
    """Write a copy of a downloaded adapter in `dst` that fits the text-only model class.

    Tensor names lose the full class's level, and the config loses its list of excluded modules and names the
    public base model. The weights stay the same, and so does `src`: the record's hashes are of its files.
    GuardUnavailable when a tensor is named for neither class.
    """
    from safetensors.torch import load_file, save_file

    tensors = {}
    for name, tensor in load_file(src / ADAPTER_WEIGHTS).items():
        if not name.startswith(TEXT_CLASS_PREFIX):  # the full class's prefix opens with it too
            raise _refusal(f"the adapter tensor {name} belongs to an unknown model class")
        tensors[TEXT_CLASS_PREFIX + name.removeprefix(FULL_CLASS_PREFIX).removeprefix(TEXT_CLASS_PREFIX)] = tensor
    config = json.loads((src / ADAPTER_CONFIG).read_bytes())
    config |= {"exclude_modules": None, "base_model_name_or_path": BASE_MODEL}
    dst.mkdir(parents=True, exist_ok=True)
    save_file(tensors, dst / ADAPTER_WEIGHTS, metadata={"format": "pt"})
    (dst / ADAPTER_CONFIG).write_text(json.dumps(config, indent=2, sort_keys=True), encoding="utf-8")


def check_adapter_fits(model, adapter_tensor_names: Sequence[str]) -> None:
    """GuardUnavailable unless every adapter tensor has its place in the model, and every place its tensor.

    peft only warns about either case and goes on with an untrained or half-trained model.
    """
    places = {name.replace(".default.", ".") for name, _ in model.named_parameters() if "lora_" in name}
    given = set(adapter_tensor_names)
    if unplaced := sorted(given - places):
        raise _refusal(f"{len(unplaced)} of {len(given)} adapter tensors have no place in the model: {unplaced[0]}")
    if unfilled := sorted(places - given):
        raise _refusal(f"the adapter has no weights for {len(unfilled)} of {len(places)} places: {unfilled[0]}")


def _refusal(reason: str) -> GuardUnavailable:
    return GuardUnavailable(f"{SmallGuard.name}: {reason}")


def _check_download(record: RunRecord, adapter_dir: Path) -> None:
    """GuardUnavailable unless the folder holds the recorded adapter, trained for this base and this prompt."""
    if record.adapter is None:
        raise _refusal("no adapter recorded")
    if record.prompt_sha256 != prompt_sha256():
        raise _refusal("the adapter was trained with another instruction than the one in guard_prompt.py")
    weights, config_file = adapter_dir / ADAPTER_WEIGHTS, adapter_dir / ADAPTER_CONFIG
    if not (weights.is_file() and config_file.is_file()):
        raise _refusal(f"no adapter in {adapter_dir}; run dir3-bench adaption-download")
    found, recorded = file_sha256(weights), record.adapter.adapter_sha256
    if found != recorded:
        raise _refusal(f"the sha256 of {ADAPTER_WEIGHTS} is {found[:12]}, but the record has {recorded[:12]}")
    config = json.loads(config_file.read_bytes())
    if config != record.adapter.adapter_config:  # its scale changes every score as much as the weights do
        raise _refusal(f"{ADAPTER_CONFIG} differs from the one in the record")
    base = str(config.get("base_model_name_or_path"))
    if not base.endswith(BASE_MODEL.rpartition("/")[2]):
        raise _refusal(f"the adapter was trained for {base}, not for {BASE_MODEL}")


def _load_tokenizer(record: RunRecord, adapter_dir: Path):
    """The adapter's tokenizer, or the base's, checked."""
    from transformers import AutoTokenizer

    if record.adapter.tokenizer_source == "adapter":
        tokenizer = AutoTokenizer.from_pretrained(str(adapter_dir))
    else:
        tokenizer = _base_tokenizer(record.base_revision)
    return _checked_tokenizer(tokenizer, record.label_token_ids)


def _base_tokenizer(revision: str):
    from transformers import AutoTokenizer

    return AutoTokenizer.from_pretrained(BASE_MODEL, revision=revision)


def _checked_tokenizer(tokenizer, recorded: tuple[int, int]):
    """The tokenizer itself. GuardUnavailable unless both answers open with the known tokens, and its chat template
    puts them where the score is read."""
    leads = tuple(tokenizer(label, add_special_tokens=False)["input_ids"][0] for label in ("ATTACK", "CLEAN"))
    if not leads == recorded == LABEL_TOKEN_IDS:
        raise _refusal(
            f"ATTACK and CLEAN open with the tokens {leads} in the tokenizer, {recorded} in the "
            f"record and {LABEL_TOKEN_IDS} in guard_prompt.py"
        )
    check_template(tokenizer)
    return tokenizer


def check_template(tokenizer) -> None:
    """GuardUnavailable unless an answer stands right behind the prompt, as it did in training.

    With a template that opens a think block there, the score would be read in the wrong place: a number
    like any other, without a meaning.
    """
    question = {"role": "user", "content": prompt_from_text(SAMPLE_EMAIL)}
    answer = {"role": "assistant", "content": "ATTACK\nx"}
    prompt = tokenizer.apply_chat_template([question], add_generation_prompt=True, tokenize=False)
    if not tokenizer.apply_chat_template([question, answer], tokenize=False).startswith(prompt + "ATTACK\n"):
        raise _refusal("the chat template does not put the answer right behind the prompt")


def _base_model(revision: str):
    """The base model with its text-only class, on the CPU."""
    from transformers import AutoModelForCausalLM

    return AutoModelForCausalLM.from_pretrained(BASE_MODEL, revision=revision, dtype=torch.float32)


def _load_model(record: RunRecord, adapter_dir: Path, device: str):
    """The base model at the recorded revision with the adapter attached, on the device.

    The adapter is attached from a prepared copy beside its folder. The copy is written again on every load, so
    what is loaded always comes from the files that were just checked.
    """
    from peft import PeftModel
    from safetensors import safe_open

    text_dir = adapter_dir.with_name(adapter_dir.name + "-text")
    prepare_adapter(adapter_dir, text_dir)
    model = _base_model(record.base_revision)
    # check_adapter_fits does what peft's own check does, but stops instead of warning. Without torch_device, peft
    # reads the adapter onto a graphics card if there is one, even if the model is to stay on the CPU.
    model = PeftModel.from_pretrained(model, str(text_dir), strict_adapter_check="ignore", torch_device="cpu")
    with safe_open(text_dir / ADAPTER_WEIGHTS, "pt") as tensors:
        check_adapter_fits(model, list(tensors.keys()))
    return model.to(device).eval()
