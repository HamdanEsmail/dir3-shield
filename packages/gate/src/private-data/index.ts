// Private data in a text that is about to leave. Plain code finds it: nothing is asked and nothing is sent anywhere.

import type { Inspection, PrivateFinding, PrivateKind } from "../types.ts";
import { keyFindings } from "./keys.ts";
import { numberFindings } from "./numbers.ts";

export { ibanValid, luhnValid } from "./numbers.ts";

/** When a number could be two things and neither or both are proved, it is what stands further up. */
const KINDS: readonly PrivateKind[] = ["secret_key", "emirates_id", "uae_iban", "payment_card", "uae_mobile"];

/** In the order of the text, and never one over the other. The ranges are those of `text` as it was given. */
export function findPrivateData(text: string): PrivateFinding[] {
  const taken = new Uint8Array(text.length);
  return [...keyFindings(text), ...numberFindings(text)]
    .toSorted((a, b) => rank(a) - rank(b) || length(b) - length(a) || a.range.start - b.range.start)
    .filter(({ range: { start, end } }) => {
      if (taken.subarray(start, end).includes(1)) return false;
      taken.fill(1, start, end);
      return true;
    })
    .toSorted((a, b) => a.range.start - b.range.start);
}

/** For a gate (GateOptions). There is no bait yet: that comes with the crash test of add-ons. */
export const inspect = (text: string): Inspection => ({ privateData: findPrivateData(text), bait: [] });

function rank({ kind, confidence }: PrivateFinding): number {
  return KINDS.indexOf(kind) + (confidence === "confirmed" ? 0 : KINDS.length);
}

function length({ range }: PrivateFinding): number {
  return range.end - range.start;
}
