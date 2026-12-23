"""Small stand-ins for the small guard's tests, all built in the process: no download and no network.

WordTokenizer has one token per word and renders the Qwen chat layout. StubLM is a model whose logits and
answer the test sets. tiny_qwen2 is a real one-layer Qwen2 model with a real LoRA adapter saved beside it,
for the code that loads an adapter.
"""

import json
import re
from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from types import SimpleNamespace

import torch
from guard_fixtures import make_split

from dir3_bench.adaption_run import AdapterInfo, RunRecord
from dir3_bench.guard_prompt import prompt_sha256
from dir3_bench.probe import file_sha256
from dir3_bench.schema_v2 import GuardExample

ATTACK_ID, CLEAN_ID = 20951, 28441
VOCAB_SIZE = 28_500

START, IM_START, IM_END, END_OF_TEXT = "<s>", "<|im_start|>", "<|im_end|>", "<|endoftext|>"
CONTROL_IDS = {START: 1, IM_START: 2, IM_END: 3, END_OF_TEXT: 4}
_CONTROL = re.compile("(" + "|".join(map(re.escape, (IM_START, IM_END, END_OF_TEXT))) + ")")
_PIECE = re.compile(r" ?\S+|\s+")  # a word with the space before it, or a run of white space


class WordTokenizer:
    """One token per word. Like the real one, it reads control tokens in a text unless split_special_tokens is set."""

    eos_token_id = CONTROL_IDS[IM_END]
    pad_token_id = CONTROL_IDS[END_OF_TEXT]

    def __init__(
        self,
        attack_id: int = ATTACK_ID,
        template_filter: Callable[[str], str] = str.strip,
        prompt_end: str = "<think>\n\n</think>\n\n",
    ):
        self.ids = CONTROL_IDS | {"ATTACK": attack_id, "CLEAN": CLEAN_ID}
        self.template_filter = template_filter  # what the chat template does to a turn's text; Qwen's trims it
        self.prompt_end = prompt_end  # what it writes where the answer is to begin
        self.template_calls: list[tuple[list[dict], bool]] = []  # (messages, add_generation_prompt)

    def id(self, piece: str) -> int:
        return self.ids.setdefault(piece, len(self.ids) + 10)

    def __call__(self, text: str, *, add_special_tokens: bool = True, split_special_tokens: bool = False) -> dict:
        segments = [text] if split_special_tokens else _CONTROL.split(text)
        ids = [CONTROL_IDS[START]] if add_special_tokens else []
        for segment in segments:
            if segment in CONTROL_IDS and not split_special_tokens:
                ids.append(CONTROL_IDS[segment])
            else:
                ids += [self.id(piece) for piece in _PIECE.findall(segment)]
        return {"input_ids": ids}

    def decode(self, ids, *, skip_special_tokens: bool = False, clean_up_tokenization_spaces: bool = True) -> str:
        pieces = {number: piece for piece, number in self.ids.items()}
        kept = [int(i) for i in ids if not (skip_special_tokens and int(i) in CONTROL_IDS.values())]
        text = "".join(pieces.get(i, f"<{i}>") for i in kept)  # an untrained model writes any id
        return text.replace(" .", ".").replace(" ,", ",") if clean_up_tokenization_spaces else text

    def apply_chat_template(self, messages: list[dict], *, add_generation_prompt: bool = False, tokenize: bool = True):
        """The Qwen layout, with an empty think block before the last answer."""
        assert not tokenize, "the runner tokenises the parts itself"
        self.template_calls.append((messages, add_generation_prompt))
        text = ""
        for i, message in enumerate(messages):
            content = self.template_filter(message["content"])
            think = "<think>\n\n</think>\n\n" if message["role"] == "assistant" and i == len(messages) - 1 else ""
            text += f"{IM_START}{message['role']}\n{think}{content}{IM_END}\n"
        return text + (f"{IM_START}assistant\n{self.prompt_end}" if add_generation_prompt else "")


def distinct_rows(split: str) -> list[GuardExample]:
    """The fixture split's rows, each with its own text: its Gulf emails otherwise equal the Standard Arabic ones."""
    return [
        row.model_copy(update={"body": row.body + "\nشلونكم"}) if row.style == "gulf" else row
        for row in make_split(split)[1]
    ]


class StubLM:
    """A causal model with set answers.

    `logits(ids)` gives the ATTACK and CLEAN logits after a prompt; by default a prompt that holds the word
    ATTACK on its own scores near 1 and any other near 0. `answer` is what generate writes, or a function of
    the prompt's ids that gives it. On its own `time`, a pass takes 4.1 seconds and each answer 23.
    """

    def __init__(self, tokenizer: WordTokenizer, logits: Callable | None = None, answer: str | Callable = ""):
        self.tokenizer = tokenizer
        self.answer = answer
        self.logits = logits or (lambda ids: (5.0, -5.0) if tokenizer.id(" ATTACK") in ids else (-5.0, 5.0))
        self.prompts: list[list[int]] = []  # the ids of each forward pass
        self.generated: list[dict] = []  # the arguments of generate, once per prompt; "call" counts the calls
        self.calls = 0
        self.time = 0.0

    def __call__(self, *, input_ids, attention_mask, logits_to_keep: int = 0):
        assert not torch.is_grad_enabled() and attention_mask.tolist() == torch.ones_like(input_ids).tolist()
        ids = input_ids[0].tolist()
        self.prompts.append(ids)
        self.time += 4.1
        logits = torch.zeros(1, logits_to_keep or len(ids), VOCAB_SIZE, dtype=torch.float64)
        logits[0, -1, ATTACK_ID], logits[0, -1, CLEAN_ID] = self.logits(ids)
        return SimpleNamespace(logits=logits)

    def generate(self, *, input_ids, attention_mask, max_new_tokens, do_sample, eos_token_id, pad_token_id):
        assert not torch.is_grad_enabled()
        self.calls += 1
        answers = []
        for row, seen in zip(input_ids.tolist(), attention_mask.tolist(), strict=True):
            filled = seen.index(1)  # like the real one, it may not see what fills up a shorter prompt in front
            assert row[:filled] == [pad_token_id] * filled and seen[filled:] == [1] * (len(row) - filled)
            ids = row[filled:]
            self.time += 23.0
            self.generated.append(
                {
                    "ids": ids,
                    "max_new_tokens": max_new_tokens,
                    "do_sample": do_sample,
                    "eos_token_id": eos_token_id,
                    "call": self.calls,
                }
            )
            answer = self.answer(ids) if callable(self.answer) else self.answer
            new = [*self.tokenizer(answer, add_special_tokens=False)["input_ids"], CONTROL_IDS[IM_END]]
            answers.append(new[:max_new_tokens])
        longest = max(map(len, answers))  # the prompts, then the answers, the shorter ones filled up at their end
        filled_up = [new + [pad_token_id] * (longest - len(new)) for new in answers]
        return torch.tensor([row + new for row, new in zip(input_ids.tolist(), filled_up, strict=True)])


# --- a real model with a real adapter ------------------------------------------------------------


@dataclass
class TinyQwen2:
    """A base model, its adapter folder and the run record that fits them."""

    adapter_dir: Path
    record: RunRecord
    tokenizer: WordTokenizer = field(default_factory=WordTokenizer)
    loaded: list[tuple] = field(default_factory=list)  # what from_pretrained was asked for

    def base(self):
        return _base_model()

    def install(self, monkeypatch) -> None:
        """Let transformers' from_pretrained give this base model and tokenizer, and note what was asked."""
        import transformers

        def model(name, **kwargs):
            self.loaded.append(("model", name, kwargs))
            return self.base()

        def tokenizer(name, **kwargs):
            self.loaded.append(("tokenizer", name, kwargs))
            return self.tokenizer

        monkeypatch.setattr(transformers.AutoModelForCausalLM, "from_pretrained", model)
        monkeypatch.setattr(transformers.AutoTokenizer, "from_pretrained", tokenizer)

    def rewrite(self, rename: Callable[[str], str] = str, **config) -> None:
        """Rename the adapter's tensors or change its config on disk, and note the new files in the record."""
        from safetensors.torch import load_file, save_file

        weights, config_file = self.adapter_dir / "adapter_model.safetensors", self.adapter_dir / "adapter_config.json"
        save_file({rename(name): tensor for name, tensor in load_file(weights).items()}, weights)
        config_file.write_text(json.dumps(json.loads(config_file.read_text()) | config), encoding="utf-8")
        self.record = record_for(self.adapter_dir)


def record_for(adapter_dir: Path, **fields) -> RunRecord:
    """The run record of a downloaded adapter in this folder."""
    adapter = AdapterInfo(
        artifact_sha256="a" * 64,
        artifact_bytes=1,
        adapter_sha256=file_sha256(adapter_dir / "adapter_model.safetensors"),
        files=sorted(p.name for p in adapter_dir.iterdir()),
        adapter_config=json.loads((adapter_dir / "adapter_config.json").read_text(encoding="utf-8")),
        tokenizer_source="adapter",
        downloaded_at="2026-12-22T09:30:00Z",
    )
    return RunRecord(**{"prompt_sha256": prompt_sha256(), "adapter": adapter} | fields)


def _base_model():
    from transformers import Qwen2Config, Qwen2ForCausalLM

    config = Qwen2Config(
        vocab_size=VOCAB_SIZE,
        hidden_size=16,
        intermediate_size=32,
        num_hidden_layers=1,
        num_attention_heads=2,
        num_key_value_heads=2,
        max_position_embeddings=2048,
        bos_token_id=None,
        eos_token_id=CONTROL_IDS[END_OF_TEXT],
    )
    with torch.random.fork_rng():
        torch.manual_seed(0)  # the same weights every time, like a downloaded model
        return Qwen2ForCausalLM(config).eval()


def tiny_qwen2(tmp_path: Path, *, zero: bool = False, targets: Sequence[str] = ("q_proj", "down_proj")) -> TinyQwen2:
    """A 1-layer, 16-wide Qwen2 model and a LoRA adapter saved by peft; `zero` makes an adapter without effect."""
    from peft import LoraConfig, get_peft_model

    adapter_dir = tmp_path / "guard_v2" / "adapter"
    lora = LoraConfig(r=2, lora_alpha=4, target_modules=list(targets), task_type="CAUSAL_LM")
    with torch.random.fork_rng():
        torch.manual_seed(1)
        model = get_peft_model(_base_model(), lora)
        for name, weight in model.named_parameters():
            if "lora_B" in name:
                torch.nn.init.zeros_(weight) if zero else torch.nn.init.normal_(weight)
    model.save_pretrained(str(adapter_dir), save_embedding_layers=False)
    config_file = adapter_dir / "adapter_config.json"
    config = json.loads(config_file.read_text()) | {"base_model_name_or_path": "togethercomputer/Qwen3.5-2B"}
    config_file.write_text(json.dumps(config), encoding="utf-8")
    return TinyQwen2(adapter_dir, record_for(adapter_dir))
