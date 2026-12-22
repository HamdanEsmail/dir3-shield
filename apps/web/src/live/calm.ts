"use client";

import { useSyncExternalStore } from "react";

const query = "(prefers-reduced-motion: reduce)";

/** Whether the visitor wants no motion. */
export const isCalm = () => matchMedia(query).matches;

export const useCalm = () => useSyncExternalStore(onChange, isCalm, () => false);

function onChange(tell: () => void) {
  const list = matchMedia(query);
  list.addEventListener("change", tell);
  return () => list.removeEventListener("change", tell);
}
