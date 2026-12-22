"use client";

import { useState } from "react";

/**
 * Whether something came while the visitor waited for it. What the page brings with it was there before they came, so it
 * does not move and nothing scrolls to it.
 */
export function useCame(isHere: boolean, isAwaited: boolean): boolean {
  const [wasAwaited, setWasAwaited] = useState(isAwaited);
  if (isAwaited && !wasAwaited) setWasAwaited(true);
  return isHere && wasAwaited;
}
