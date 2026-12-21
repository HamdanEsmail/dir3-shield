"""Guard keys, what each guard is, and how to build it.

Importing this module never imports torch or transformers: the classifier
adapter is imported inside its builder, so commands that only read results run
without the model dependencies installed. The Claude-backed guards (judge,
decode+ara, decode+pg2) read the committed answer cache only, through
default_llm(live=False); a decode guard imports torch only when its inner
classifier is built.
"""

from dataclasses import dataclass
from typing import Literal

from dir3_bench.guards.base import Guard, GuardUnavailable

ATTACK_INDEX = 1  # the attack class is index 1 for every classifier guard below


@dataclass(frozen=True)
class GuardSpec:
    """What a guard is. built_for is one sentence: from its model card for a classifier, or what a
    Claude-backed guard does. model_id is the classifier a guard loads, None for the judge.

    claude_step names the Claude step whose answers the guard reads from the committed cache, so
    its measured time leaves that step out: "judge" (the whole check is a cached answer, so no time
    is measured), "decode" (the rewriting before the classifier is cached; only the classifier is
    timed), or None for a guard that reads no Claude answers. It is also the step the built guard
    names in its llm_answers() record.
    """

    key: str
    display: str
    model_id: str | None
    gated: bool
    built_for: str
    claude_step: Literal["decode", "judge"] | None = None


GUARD_SPECS: dict[str, GuardSpec] = {
    spec.key: spec
    for spec in (
        GuardSpec(
            key="protectai",
            display="ProtectAI DeBERTa v2",
            model_id="protectai/deberta-v3-base-prompt-injection-v2",  # labels {0: SAFE, 1: INJECTION}
            gated=False,
            built_for="prompt injections in English; its card says it does not handle non-English prompts",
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
        ),
        GuardSpec(
            key="pg2",
            display="Llama Prompt Guard 2 (86M)",
            model_id="meta-llama/Llama-Prompt-Guard-2-86M",
            gated=True,
            built_for="explicit prompt attacks and jailbreaks, multilingual",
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
        ),
    )
}

DECODE_PREFIX = "decode+"


def build_guard(key: str) -> Guard:
    """Build the guard named by key.

    Raises KeyError for an unknown key, and GuardUnavailable, with a reason safe
    to print, for any guard that cannot be loaded.
    """
    if key not in GUARD_SPECS:
        raise KeyError(f"unknown guard {key!r}; known guards: {', '.join(GUARD_SPECS)}")
    spec = GUARD_SPECS[key]
    try:
        if key == "judge":
            return _build_judge()
        if key.startswith(DECODE_PREFIX):
            return _build_decode(key, key.removeprefix(DECODE_PREFIX))
        return _build_classifier(spec)
    except GuardUnavailable:
        raise
    except Exception as err:  # missing dependencies, download refused, ...: the guard is not run
        raise GuardUnavailable.from_error(key, err) from None


def _build_classifier(spec: GuardSpec) -> Guard:
    from dir3_bench.guards.hf_classifier import HFClassifierGuard  # lazy: keeps torch out of plain imports

    return HFClassifierGuard.from_hub(spec.key, spec.model_id, attack_index=ATTACK_INDEX)


def _build_judge() -> Guard:
    from dir3_bench.guards.llm_guards import LLMJudgeGuard
    from dir3_bench.llm.client import default_llm

    return LLMJudgeGuard(default_llm(live=False))


def _build_decode(key: str, inner_key: str) -> Guard:
    """The registry's inner guard (built here, so torch loads only now) behind the cached decoder."""
    from dir3_bench.guards.llm_guards import DecodeFirstGuard
    from dir3_bench.llm.client import default_llm

    try:
        inner = build_guard(inner_key)
    except GuardUnavailable as err:
        raise GuardUnavailable(f"{key}: inner guard not available ({err})") from None
    return DecodeFirstGuard(inner, default_llm(live=False))
