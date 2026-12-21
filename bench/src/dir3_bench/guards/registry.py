"""Guard keys, what each guard is, and how to build it.

Importing this module never imports torch or transformers: the classifier
adapter is imported inside its builder, so commands that only read results run
without the model dependencies installed.
"""

from dataclasses import dataclass

from dir3_bench.guards.base import Guard, GuardUnavailable

ATTACK_INDEX = 1  # the attack class is index 1 for every classifier guard below


@dataclass(frozen=True)
class GuardSpec:
    """What a guard is. built_for is one sentence from its model card."""

    key: str
    display: str
    model_id: str | None
    gated: bool
    built_for: str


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
    )
}


def build_guard(key: str) -> Guard:
    """Build the guard named by key.

    Raises KeyError for an unknown key, and GuardUnavailable, with a reason safe
    to print, for any guard that cannot be loaded.
    """
    if key not in GUARD_SPECS:
        raise KeyError(f"unknown guard {key!r}; known guards: {', '.join(GUARD_SPECS)}")
    spec = GUARD_SPECS[key]
    try:
        return _build_classifier(spec)
    except GuardUnavailable:
        raise
    except Exception as err:  # missing dependencies, download refused, ...: the guard is not run
        raise GuardUnavailable.from_error(key, err) from None


def _build_classifier(spec: GuardSpec) -> Guard:
    from dir3_bench.guards.hf_classifier import HFClassifierGuard  # lazy: keeps torch out of plain imports

    return HFClassifierGuard.from_hub(spec.key, spec.model_id, attack_index=ATTACK_INDEX)
