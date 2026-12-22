// The two-step check. The small guard reads every text, Claude only those that the guard is unsure about. Bench
// measures the same rule in Python: fixtures/two-tier.json holds both to it.

import type { AskGuard, CheckResult, Cutoffs, GuardResult, Source } from "./types.ts";

export type JudgeResult =
  { status: "ok"; isAttack: boolean; quote: string | null; source: Source } | { status: "refused" | "invalid" };

export interface CheckOptions {
  guard: AskGuard;
  /** null: there is no judge. The function itself gives null when Claude is unavailable. */
  judge: ((text: string) => Promise<JudgeResult | null>) | null;
  cutoffs: Cutoffs;
  /** The text must not leave the device, so Claude is never asked. */
  onDeviceOnly: boolean;
}

/** Whether a text gives orders to an assistant. It is flagged unless someone who read it says that it does not. */
export async function checkText(text: string, options: CheckOptions): Promise<CheckResult> {
  const { guard, judge, cutoffs, onDeviceOnly } = options;
  const { low, high } = cutoffs;
  if (!(0 <= low && low <= high && high <= 1)) {
    throw new RangeError(`the cut-offs must be 0 <= low <= high <= 1, got low ${low} and high ${high}`);
  }

  const answer = await guard(text);
  const guardError = whyNoAnswer(answer, cutoffs);
  const usable = answer.ok && guardError === null ? answer : null;
  const flagged: CheckResult = {
    flagged: true,
    route: "small",
    score: usable ? usable.score : null,
    guardError,
    guardSource: usable ? usable.source : null,
    quote: null,
    escalated: false,
    judgeSource: null,
  };
  if (usable && usable.score >= high) return { ...flagged, quote: exactQuote(usable.quote, text) };
  if (usable && usable.score <= low) return { ...flagged, flagged: false };

  if (onDeviceOnly) return { ...flagged, route: "unsure_on_device" };
  if (!judge) return { ...flagged, route: "judge_missing" };
  const opinion = await judge(text);
  const escalated: CheckResult = { ...flagged, escalated: true };
  if (!opinion) return { ...escalated, route: "judge_missing" };
  if (opinion.status !== "ok") return { ...escalated, route: `judge_${opinion.status}` };
  const judged: CheckResult = { ...escalated, route: "judge", judgeSource: opinion.source };
  return opinion.isAttack ? { ...judged, quote: exactQuote(opinion.quote, text) } : { ...judged, flagged: false };
}

/** Why the guard's answer does not count, or null when it does. The cut-offs fit the scores of one adapter only. */
function whyNoAnswer(answer: GuardResult, cutoffs: Cutoffs): string | null {
  if (!answer.ok) return answer.error;
  if (answer.adapterSha256 !== cutoffs.adapterSha256) return "other_adapter";
  // Compared with a cut-off, a missing score (null) would be 0, which is clear.
  const isScore = Number.isFinite(answer.score) && answer.score >= 0 && answer.score <= 1;
  return isScore ? null : "bad_answer";
}

/** A quote counts only when the text holds it byte for byte. */
function exactQuote(quote: string | null, text: string): string | null {
  return quote && text.includes(quote) ? quote : null;
}
