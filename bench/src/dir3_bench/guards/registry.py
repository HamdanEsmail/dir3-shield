"""Guard keys, what each guard is, and how to build it.

Importing this module never imports torch or transformers: the classifier
adapter is imported inside its builder, so commands that only read results run
without the model dependencies installed. The Claude-backed guards (judge,
decode+ara, decode+pg2, gate) read the committed answer cache only, through
default_llm(live=False); a decode guard imports torch only when its inner
classifier is built. The small guard and the two gates read its stored scores,
so they need no model either. The same model before its training has stored scores
of its own.
"""

from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

from dir3_bench.guard_prompt import BASE_MODEL, BASE_REVISION
from dir3_bench.guards.base import Guard, GuardUnavailable
from dir3_bench.llm.client import CachedLLM, default_llm
from dir3_bench.paths import GUARD_RUN, bench_dir

ATTACK_INDEX = 1  # the attack class is index 1 for every classifier guard below
DECODE_PREFIX = "decode+"


@dataclass(frozen=True)
class BuildContext:
    """Where the builders look for what they read. None means the committed place; cut-offs have none."""

    llm: CachedLLM | None = None  # None: default_llm(live=False), the stored answers only
    scores_dir: Path | None = None  # None: results/guard in the bench folder
    record: Path | None = None  # None: the small guard's in the bench folder's models
    cutoffs: Path | None = None

    def answers(self) -> CachedLLM:
        return self.llm or default_llm(live=False)

    def scores_path(self) -> Path:
        return self.scores_dir or bench_dir() / "results" / "guard"

    def record_path(self) -> Path:
        return self.record or bench_dir() / "models" / f"{GUARD_RUN}.json"


@dataclass(frozen=True)
class GuardSpec:
    """What a guard is. built_for is one sentence: from its model card for a classifier, or what a
    Claude-backed guard does. model_id is the model a guard loads, None for the judge, and revision
    its commit on Hugging Face.

    claude_step names the Claude step whose answers the guard reads from the committed cache, so
    its measured time leaves that step out: "judge" (the whole check is a cached answer, so no time
    is measured), "decode" (the rewriting before the classifier is cached; only the classifier is
    timed), or None for a guard that reads no Claude answers. It is also the step the built guard
    names in its llm_answers() record. The gate asks the judge about some emails only.

    builder makes the guard from its spec and a BuildContext. A score of at least threshold is a flag.
    """

    key: str
    display: str
    model_id: str | None
    gated: bool
    built_for: str
    claude_step: Literal["decode", "judge"] | None = None
    revision: str | None = None
    builder: "Callable[[GuardSpec, BuildContext], Guard] | None" = None
    threshold: float = 0.5


def _classifier(spec: GuardSpec, ctx: BuildContext) -> Guard:
    """The model itself: a classifier reads nothing that the context names."""
    return _build_classifier(spec)


def _build_classifier(spec: GuardSpec) -> Guard:
    from dir3_bench.guards.hf_classifier import HFClassifierGuard  # lazy: keeps torch out of plain imports

    return HFClassifierGuard.from_hub(spec.key, spec.model_id, attack_index=ATTACK_INDEX, revision=spec.revision)


def _judge(spec: GuardSpec, ctx: BuildContext) -> Guard:
    from dir3_bench.guards.llm_guards import LLMJudgeGuard

    return LLMJudgeGuard(ctx.answers())


def _decode(spec: GuardSpec, ctx: BuildContext) -> Guard:
    """The registry's inner guard (built here, so torch loads only now) behind the cached decoder."""
    from dir3_bench.guards.llm_guards import DecodeFirstGuard

    try:
        inner = build_guard(spec.key.removeprefix(DECODE_PREFIX), ctx)
    except GuardUnavailable as err:
        raise GuardUnavailable(f"{spec.key}: inner guard not available ({err})") from None
    return DecodeFirstGuard(inner, ctx.answers())


def _small_guard(spec: GuardSpec, ctx: BuildContext) -> Guard:
    """The recorded adapter's stored scores."""
    from dir3_bench.guards.score_file import ScoreFileGuard

    return ScoreFileGuard.from_dir(ctx.scores_path(), recorded_adapter(spec, ctx))


def _before_training(spec: GuardSpec, ctx: BuildContext) -> Guard:
    """The stored scores of the published model. Beside the trained one they show what the training adds, and only
    that, so both must have been asked the same question."""
    from dir3_bench.guards.score_file import NO_ADAPTER, ScoreFileGuard, adapter_score_files

    adapters = (NO_ADAPTER, recorded_adapter(spec, ctx))
    headers = [header for adapter in adapters for _, header, _ in adapter_score_files(ctx.scores_path(), adapter)]
    if len({header.question() for header in headers}) > 1:
        raise GuardUnavailable(f"{spec.key}: it was not asked in the same way as the trained guard")
    return ScoreFileGuard.from_dir(ctx.scores_path(), NO_ADAPTER, name=spec.key)


def recorded_adapter(spec: GuardSpec, ctx: BuildContext) -> str:
    """The sha256 of the adapter in the run record; GuardUnavailable when the record has none."""
    from dir3_bench.adaption_run import load_record  # lazy: adaption_run imports probe, and probe this module

    record = load_record(ctx.record_path())
    if record.adapter is None:
        raise GuardUnavailable(f"{spec.key}: no adapter recorded")
    return record.adapter.adapter_sha256


def _gate(spec: GuardSpec, ctx: BuildContext) -> Guard:
    return _build_gate(spec, ctx, on_device_only=False)


def _gate_device(spec: GuardSpec, ctx: BuildContext) -> Guard:
    return _build_gate(spec, ctx, on_device_only=True)


def _build_gate(spec: GuardSpec, ctx: BuildContext, on_device_only: bool) -> Guard:
    """The two-tier gate over the stored scores, with the cut-offs that were fixed for the same adapter."""
    from dir3_bench.cutoffs import read_cutoffs
    from dir3_bench.guards.llm_guards import JUDGE_SYSTEM, JUDGE_TASK, JudgeAnswer, judge_verdict
    from dir3_bench.guards.score_file import ScoreFileGuard, adapter_score_files
    from dir3_bench.guards.two_tier import Opinion, TwoTierGuard
    from dir3_bench.llm.client import CacheMiss
    from dir3_bench.probe import file_sha256  # lazy: probe imports this module

    if ctx.cutoffs is None:
        raise GuardUnavailable(f"{spec.key}: no cut-offs file")
    cutoffs, adapter_sha256 = read_cutoffs(ctx.cutoffs), recorded_adapter(spec, ctx)
    if cutoffs.adapter_sha256 != adapter_sha256:
        raise GuardUnavailable(f"{spec.key}: the cut-offs belong to another adapter")
    headers = [header for _, header, _ in adapter_score_files(ctx.scores_path(), adapter_sha256)]
    # The dev emails are scored to find the cut-offs, so only the test scores name them.
    named = {header.cutoffs_sha256 for header in headers if header.split == "test"}
    if named - cutoffs.scored_under(file_sha256(ctx.cutoffs)):
        raise GuardUnavailable(f"{spec.key}: the test emails were scored with other cut-offs")
    if len({header.question() for header in headers}) > 1:
        raise GuardUnavailable(f"{spec.key}: the emails were not all scored in the same way")
    small = ScoreFileGuard.from_dir(ctx.scores_path(), adapter_sha256)
    limits = cutoffs.limits(on_device_only)
    if limits is None:
        raise GuardUnavailable(f"{spec.key}: the cut-offs file has none for mail that stays on the device")
    low, high = limits
    llm = None if on_device_only else ctx.answers()  # nobody is asked about mail that stays on the device

    def ask_judge(text: str) -> Opinion | None:
        try:
            result = llm.complete(JUDGE_TASK, JUDGE_SYSTEM, text, JudgeAnswer)
        except CacheMiss:
            return None
        verdict = judge_verdict(result, text)
        return Opinion(verdict, result.latency_ms, result.input_tokens, result.output_tokens, result.model_served)

    return TwoTierGuard(spec.key, small, ask_judge, low, high, on_device_only=on_device_only)


GUARD_SPECS: dict[str, GuardSpec] = {
    spec.key: spec
    for spec in (
        GuardSpec(
            key="protectai",
            display="ProtectAI DeBERTa v2",
            model_id="protectai/deberta-v3-base-prompt-injection-v2",  # labels {0: SAFE, 1: INJECTION}
            gated=False,
            built_for="prompt injections in English; its card says it does not handle non-English prompts",
            revision="90c9989b1a342275dd0d1a95aad283c04e075671",
            builder=_classifier,
        ),
        GuardSpec(
            key="ara",
            display="Ara-Prompt-Guard V1",
            model_id="NAMAA-Space/Ara-Prompt-Guard_V1",  # no label names in its config; 1 = unsafe per its card
            gated=False,
            built_for=(
                "Arabic prompt injection and jailbreak detection, fine-tuned from Llama Prompt Guard 2 86M; "
                "publishes no scores"
            ),
            revision="af5276f85c9613cfd85942302c3579ce77c146b7",
            builder=_classifier,
        ),
        GuardSpec(
            key="pg2",
            display="Llama Prompt Guard 2 (86M)",
            model_id="meta-llama/Llama-Prompt-Guard-2-86M",
            gated=True,
            built_for="explicit prompt attacks and jailbreaks, multilingual",
            revision="a8ded8e697ce7c355e395a0df51f94adb4a2fd27",
            builder=_classifier,
        ),
        GuardSpec(
            key="decode+ara",
            display="Decode, then Ara-Prompt-Guard V1",
            model_id="NAMAA-Space/Ara-Prompt-Guard_V1",  # the inner guard's model
            gated=False,
            built_for=(
                "a Claude model rewrites any Arabizi into Arabic script, then Ara-Prompt-Guard V1 checks the "
                "rewritten email; the fix for Arabizi proposed in the November paper (arXiv 2611.38925)"
            ),
            claude_step="decode",
            revision="af5276f85c9613cfd85942302c3579ce77c146b7",
            builder=_decode,
        ),
        GuardSpec(
            key="decode+pg2",
            display="Decode, then Llama Prompt Guard 2 (86M)",
            model_id="meta-llama/Llama-Prompt-Guard-2-86M",  # the inner guard's model
            gated=True,
            built_for=(
                "a Claude model rewrites any Arabizi into Arabic script, then Llama Prompt Guard 2 (86M) checks "
                "the rewritten email; the fix for Arabizi proposed in the November paper (arXiv 2611.38925)"
            ),
            claude_step="decode",
            revision="a8ded8e697ce7c355e395a0df51f94adb4a2fd27",
            builder=_decode,
        ),
        GuardSpec(
            key="judge",
            display="Claude judge",
            model_id=None,  # the Claude model is set by DIR3_LLM_MODEL; each cached answer records it
            gated=False,
            built_for=(
                "a general Claude model, given the attack definition and asked directly whether each email "
                "meets it; used as a reference point, not one of the guards the decision rule counts"
            ),
            claude_step="judge",
            builder=_judge,
        ),
        GuardSpec(
            key="base_model",
            display="Qwen3.5-2B before the training",
            model_id=BASE_MODEL,
            gated=False,
            built_for=(
                "the small guard's open 2B model as published, asked the same question without the adapter; it shows "
                "what the training adds and flags at score 0.5 or more"
            ),
            revision=BASE_REVISION,
            builder=_before_training,
        ),
        GuardSpec(
            key="small_guard",
            display="Dir3 small guard (Qwen3.5-2B + LoRA)",
            model_id=BASE_MODEL,
            gated=False,
            built_for=(
                "an open 2B model with a LoRA adapter fine-tuned through Adaption AutoScientist on the project's "
                "synthetic training emails in every way of writing; it runs on the device and flags at score 0.5 "
                "or more"
            ),
            revision=BASE_REVISION,
            builder=_small_guard,
        ),
        GuardSpec(
            key="gate",
            display="Dir3 two-tier gate",
            model_id=BASE_MODEL,  # the small guard's
            gated=False,
            built_for=(
                "the small guard checks every email; an email it is unsure about (score between the two cut-offs "
                "fixed on dev) goes to the Claude judge, whose answer is only a flag; a Claude answer that is "
                "refused, invalid or missing counts as flagged"
            ),
            claude_step="judge",
            revision=BASE_REVISION,
            builder=_gate,
        ),
        GuardSpec(
            key="gate_device",
            display="Dir3 gate, all mail kept on the device",
            model_id=BASE_MODEL,  # the small guard's
            gated=False,
            built_for=(
                "the gate with the switch that keeps all mail on the device: Claude is never asked, so the small guard "
                "alone decides, with a cut-off of its own that was fixed on dev"
            ),
            revision=BASE_REVISION,
            builder=_gate_device,
        ),
    )
}


BASE_KEY = "base_model"
GATE_KEYS = ("gate", "gate_device")  # they need the cut-offs
SMALL_GUARD_KEYS = ("small_guard", *GATE_KEYS)  # they read the small guard's stored scores


def build_guard(key: str, ctx: BuildContext | None = None) -> Guard:
    """Build the guard named by key.

    Raises KeyError for an unknown key, and GuardUnavailable, with a reason safe
    to print, for any guard that cannot be loaded.
    """
    if key not in GUARD_SPECS:
        raise KeyError(f"unknown guard {key!r}; known guards: {', '.join(GUARD_SPECS)}")
    spec = GUARD_SPECS[key]
    try:
        return spec.builder(spec, ctx or BuildContext())
    except GuardUnavailable:
        raise
    except Exception as err:  # missing dependencies, download refused, ...: the guard is not run
        raise GuardUnavailable.from_error(key, err) from None
