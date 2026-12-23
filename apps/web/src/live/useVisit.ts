"use client";

import { useMemo, useSyncExternalStore } from "react";
import type { StepNumber } from "@/view/scenes";

// Which of the three steps a visitor has been through. The browser keeps it; the server has no use for it.

const STORED_AS = "dir3.visit";
const CHANGED = "dir3:visit";
let own = "";

/** The steps that are behind this visitor. In the HTML that arrives there are none. */
export function useVisit(): ReadonlySet<StepNumber> {
  const kept = useSyncExternalStore(onChange, read, () => "");
  return useMemo(() => new Set([...kept].map((step) => Number(step) as StepNumber)), [kept]);
}

export function arriveAt(step: StepNumber): void {
  const steps = read();
  if (steps.includes(String(step))) return;
  own = [...steps, step].sort().join("");
  try {
    localStorage.setItem(STORED_AS, own);
  } catch {
    // The browser keeps nothing for this page. The steps then last as long as the page is open.
  }
  dispatchEvent(new Event(CHANGED));
}

/** "13" for the first and the third step. */
function read(): string {
  try {
    const kept = localStorage.getItem(STORED_AS) ?? "";
    return /^1?2?3?$/.test(kept) ? kept : "";
  } catch {
    return own;
  }
}

function onChange(tell: () => void) {
  addEventListener(CHANGED, tell);
  addEventListener("storage", tell);
  return () => {
    removeEventListener(CHANGED, tell);
    removeEventListener("storage", tell);
  };
}
