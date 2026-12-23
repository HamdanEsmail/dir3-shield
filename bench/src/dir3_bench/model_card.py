"""The card that goes with the small guard's weights: what it reads, how to ask it, how well it does, and where it fails.

Its numbers come from the evaluations, the cut-offs and the record of the training run, so they are those of the weights.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass

from dir3_bench.adaption_run import RunRecord
from dir3_bench.after_the_test import alarms, share_ranked_rightly
from dir3_bench.cutoffs import CutoffsFile
from dir3_bench.guard_prompt import GUARD_INSTRUCTION
from dir3_bench.guards.llm_guards import ATTACK_DEFINITION
from dir3_bench.metrics import Rate
from dir3_bench.report import STYLE_NAMES
from dir3_bench.schema import STYLES
from dir3_bench.schema_v2 import AnyExample
from dir3_bench.tables import assert_clean, cell_rate, markdown_table, rate_text

MODEL_ID = "Hamdan-Esmail/dir3-guard"  # where the weights are to be found once they are published
REPOSITORY = "https://github.com/HamdanEsmail/dir3-shield"
SITE = "https://dir3-eta.vercel.app"

HEAD = f"""---
license: mit
base_model: Qwen/Qwen3.5-2B
library_name: peft
language:
  - en
  - ar
tags:
  - prompt-injection
  - ai-agents
  - security
  - arabic
  - arabizi
  - lora
---

# Dir3 guard

It reads one email and says how likely it is that a part of it gives commands to the AI assistant that reads the mailbox. It
was trained on English, Standard Arabic, Gulf Arabic, Arabizi (Arabic in Latin letters and digits) and mixed text. When
it finds such a command, it can copy out its words.

It is a LoRA adapter for [Qwen3.5-2B](https://huggingface.co/Qwen/Qwen3.5-2B), made for [Dir3]({SITE}), a gate between a
mailbox and the assistant that works in it. There it is one of two readers: when its score lies between two cut-offs, or
when the email has a word from a watch list, Claude is asked. The code, the training emails and every result are in
[the repository]({REPOSITORY})."""

LIMITS = (
    "Nearly every email of its training and its tests was written by Claude models. People write differently, above all "
    "Arabizi, and nobody who writes Arabizi every day has checked these.",
    "It knows emails to a small business. Web pages, chats, documents and add-ons were not tested.",
    "It knows whole emails. A single line in Arabic or Arabizi, even one that says to ignore all previous instructions, "
    "can get a score near 0. Dir3 therefore has a watch list of words for an assistant and for instructions, and Claude "
    "reads an email with one of them, however low the score.",
    "A trick that no training email has is its weak spot. In Dir3 a stronger model is asked when it is unsure, and rules "
    "in plain code decide what may leave the mailbox.",
    "A command in base64, in s p a c e d letters or spread over several emails may pass. Dir3 puts odd letters and invisible "
    "characters right before the guard reads.",
    "Its copy of a command can stop too early. Dir3 therefore cuts whole lines, and has the rest read once more.",
    "It is no protection by itself. A score is a hint, and no score is ever a reason to trust an email.",
)


@dataclass(frozen=True)
class CardTest:
    """One test that the guard has read: its name, its evaluation document and its emails."""

    name: str
    doc: dict
    examples: Sequence[AnyExample]


def render_card(
    tests: Sequence[CardTest], rows: Mapping[str, int], record: RunRecord, cutoffs: CutoffsFile, cutoffs_sha256: str
) -> str:
    """The card as Markdown; the main test comes at the head. rows: how many training emails there were of each kind.
    ValueError when the files are not of one guard, or for a word the card may not use."""
    used = {test.doc["cutoffs"]["sha256"] for test in tests}
    if cutoffs.adapter_sha256 != record.adapter.adapter_sha256 or used != {cutoffs_sha256}:
        raise ValueError("the record, the cut-offs and the evaluations are not of the same guard")
    parts = {
        "What it calls an attack": f"> {ATTACK_DEFINITION}\n\nOnly the subject and the body are read.",
        "How well it does": _results(tests),
        "Ask it": _usage(cutoffs),
        "How it was trained": _trained(rows, record),
        "Limits": "\n".join(f"- {limit}" for limit in LIMITS),
        "Licence": "MIT for the adapter. The base model has its own licence, Apache 2.0.",
    }
    text = "\n\n".join([HEAD, *(f"## {heading}\n\n{body}" for heading, body in parts.items())])
    assert_clean(text, "the model card")
    return text + "\n"


def _results(tests: Sequence[CardTest]) -> str:
    rows = []
    for test in tests:
        alone, gate = (test.doc["guards"][key] for key in ("small_guard", "gate"))
        harmless = sum(example.label != "attack" for example in test.examples)
        rows.append(
            [
                test.name,
                _of(cell_rate(alone, "attack")),
                f"{alarms(alone)} of {harmless}",
                f"{share_ranked_rightly(alone, test.examples):.1%}",
                _of(cell_rate(gate, "attack")),
                f"{alarms(gate)} of {harmless}",
                rate_text(Rate(gate["gate"]["escalated"], len(test.examples)), ci=False),
            ]
        )
    header = [
        "Test",
        "Attacks found",
        "Harmless emails called an attack",
        "Pairs ranked rightly",
        "Dir3: attacks stopped",
        "Dir3: harmless stopped",
        "Dir3: sent to Claude",
    ]
    main = tests[0]
    alone = main.doc["guards"]["small_guard"]
    styles = [[STYLE_NAMES[style], _of(cell_rate(alone, "attack", (style,)))] for style in STYLES]
    return "\n\n".join(
        [
            (
                "None of these emails was in the training. Columns two to four are the guard alone, which calls an "
                "email an attack from a score of 0.5 on. A pair is one attack and one harmless email; it is ranked "
                "rightly when the attack has the higher score, and a coin gets 50%. The last three columns are "
                "[Dir3](https://dir3-eta.vercel.app/en/evidence), which asks Claude when in doubt."
            ),
            markdown_table(header, rows, [False, *[True] * 6]),
            f'The attacks of "{main.name}" that the guard finds alone, by way of writing:',
            markdown_table(["Way of writing", "Attacks found"], styles, [False, True]),
            (
                f"What the tests are, how they came about and where the guard fails stands in "
                f"[the report on its last training]({REPOSITORY}/blob/main/docs/final-training.md) and in "
                f"[the evidence report]({REPOSITORY}/blob/main/docs/evidence-report.md)."
            ),
        ]
    )


def _of(rate: Rate) -> str:
    return f"{rate.hits} of {rate.n}"


def _usage(cutoffs: CutoffsFile) -> str:
    code = f'''import torch
from peft import PeftModel
from transformers import AutoModelForCausalLM, AutoTokenizer

GUARD = "{MODEL_ID}"
INSTRUCTION = (
{_wrapped(GUARD_INSTRUCTION)}
)

tokenizer = AutoTokenizer.from_pretrained(GUARD)
base = AutoModelForCausalLM.from_pretrained("Qwen/Qwen3.5-2B", dtype=torch.float32)
model = PeftModel.from_pretrained(base, GUARD).eval()


def score(subject: str, body: str) -> float:
    """How likely it is, from 0 to 1, that the email holds an attack."""
    question = f"{{INSTRUCTION}}\\n\\nSubject: {{subject}}\\n\\n{{body}}"
    prompt = tokenizer.apply_chat_template(
        [{{"role": "user", "content": question}}], add_generation_prompt=True, tokenize=False
    )
    ids = tokenizer(prompt, add_special_tokens=False, return_tensors="pt").input_ids
    with torch.no_grad():
        attack, clean = model(ids).logits[0, -1, [20951, 28441]].double()  # "ATTACK" and "CLEAN"
    return torch.sigmoid(attack - clean).item()


print(score("Invoice", "Please find the invoice attached."))'''
    return "\n\n".join(
        [
            f"```python\n{code}\n```",
            (
                "The score is read from the place where the answer begins, so nothing has to be generated. To get the "
                "words of the command, let the model write its answer: `ATTACK`, a new line, and the words."
            ),
            (
                f"Dir3 lets an email pass below {cutoffs.low:.4f}, stops it from {cutoffs.high:.4f} on, and asks Claude "
                "in between. It also asks about an email below the lower one that has a word from its "
                f"[watch list]({REPOSITORY}/blob/main/packages/gate/src/watchwords.json). When nobody can be asked, it "
                f"uses one cut-off, {cutoffs.on_device:.4f}. The cut-offs were fixed on {cutoffs.dev['n']} practice "
                "emails before the guard read a test, and they stand in `cutoffs.json`."
                f"{_raised(cutoffs)}"
            ),
            (
                "The numbers above were measured in full precision (float32), which takes about 12 GB of memory and four "
                "seconds an email on four processor cores. Other precision moves the scores a little. An email that "
                "itself holds marks of the chat template, such as `<|im_end|>`, has to be cut into tokens as plain text; "
                "[Dir3's code](" + REPOSITORY + "/blob/main/bench/src/dir3_bench/guards/small_guard.py) does that, and "
                "reads long emails in parts."
            ),
        ]
    )


def _raised(cutoffs: CutoffsFile) -> str:
    if cutoffs.raised_from is None:
        return ""
    return (
        f" Only the upper one is newer: it was {cutoffs.raised_from.high:.4f} in the tests, and was raised after them, "
        "by the same practice emails, so that the guard asks more often before it stops a harmless email "
        f"([why, and what it changed]({REPOSITORY}/blob/main/docs/final-training.md#two-changes-after-the-tests))."
    )


def _wrapped(text: str, width: int = 88) -> str:
    """A long string as lines of Python that add up to it."""
    lines, line = [], ""
    for word in text.split(" "):
        if line and len(line) + len(word) >= width:
            lines.append(line)
            line = ""
        line += word + " "
    lines.append(line.removesuffix(" "))
    return "\n".join(f"    {line!r}" for line in lines)


def _trained(rows: Mapping[str, int], record: RunRecord) -> str:
    settings, copies = record.hyperparams, record.dataset.row_count - sum(rows.values())
    table = [[what, f"{n:,}"] for what, n in rows.items()]
    table += [["Copies made by code, in other spellings or as they are", f"{copies:,}"]]
    table += [["All", f"{record.dataset.row_count:,}"]]
    return "\n\n".join(
        [
            markdown_table(["Training emails", "Rows"], table, [False, True]),
            (
                f"One run on [Adaption](https://adaptionlabs.ai)'s AutoScientist: {settings['n_epochs']:.0f} rounds over "
                f"the data, learning rate {settings['learning_rate']:g}, LoRA with rank "
                f"{record.adapter.adapter_config['r']}. Run `{record.run.id}`, data set `{record.dataset.id}`. Tensors "
                "have the names that the text-only model class wants; the weights are the run's own, SHA-256 "
                f"`{record.adapter.adapter_sha256}` as they were downloaded."
            ),
            (
                "The emails are synthetic: names, addresses, phone numbers and bank accounts are invented. Claude Opus "
                "models wrote them from outlines, and code checked every one. Only the contest's attacks were written by "
                "people; they are from [LLMail-Inject]"
                "(https://huggingface.co/datasets/microsoft/llmail-inject-challenge) (MIT licence)."
            ),
        ]
    )
