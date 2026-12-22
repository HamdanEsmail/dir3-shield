"use client";

import { useState } from "react";

/** Whether something came while the page looked on. What was there from the start does not move. */
export function useCame(isHere: boolean): boolean {
  const [wasAway, setWasAway] = useState(!isHere);
  if (!isHere && !wasAway) setWasAway(true);
  return isHere && wasAway;
}
