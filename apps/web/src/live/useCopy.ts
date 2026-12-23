"use client";

import { storeOf, useStore } from "./store";

type Came = "copied" | "byHand";

/** The text that a press was to copy last. The clipboard holds one text, whichever button has put it there. */
const last = storeOf<{ text: string; came: Came } | null>(null);
let timer: ReturnType<typeof setTimeout> | undefined;

function say(text: string, came: Came) {
  last.set({ text, came });
  clearTimeout(timer);
  // It answers the press, so it goes after a moment. Then a second press is answered, too.
  if (came === "copied") timer = setTimeout(() => last.set(null), 3000);
}

/** Copies a text. `came` tells what became of the last press, as long as it was for this text. */
export function useCopy(text: string | undefined): { came: Came | null; copy(): void } {
  const now = useStore(last);
  return {
    came: now && now.text === text ? now.came : null,
    async copy() {
      if (text === undefined) return;
      try {
        await navigator.clipboard.writeText(text);
        say(text, "copied");
      } catch {
        say(text, "byHand");
      }
    },
  };
}
