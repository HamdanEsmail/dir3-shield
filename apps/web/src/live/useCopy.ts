"use client";

import { useState } from "react";

/** Copies a text. What came of it is said until another text stands in its place. */
export function useCopy(text: string | undefined): { came: "copied" | "byHand" | null; copy(): void } {
  const [last, setLast] = useState<{ text: string; came: "copied" | "byHand" } | null>(null);
  return {
    came: last && last.text === text ? last.came : null,
    async copy() {
      if (text === undefined) return;
      try {
        await navigator.clipboard.writeText(text);
        setLast({ text, came: "copied" });
      } catch {
        setLast({ text, came: "byHand" });
      }
    },
  };
}
