"use client";

import { useEffect, useState, useSyncExternalStore } from "react";
import { type Memory, type Stage, follow, nothingHeard, stageOf, stopwatch } from "@/view/show";
import type { ControlRoomView, Opening, SceneNumber } from "@/view/types";
import { useCalm } from "./calm";

// The memory of the show (view/show.ts) lasts as long as the page is open, not as long as the control room is on it: a
// change of language in the middle goes on in the middle, and a scene that was over does not play again, also when the
// visitor has looked at the other one in between.
let memory: Memory = nothingHeard;
const watchers = new Set<() => void>();

function remember(next: Memory) {
  if (next === memory) return;
  memory = next;
  for (const tell of watchers) tell();
}

function onMemory(tell: () => void) {
  watchers.add(tell);
  return () => void watchers.delete(tell);
}

let clock: ReturnType<typeof stopwatch> | undefined;

/** The time for which this page has been looked at. */
function time(): number {
  if (typeof document === "undefined") return 0;
  if (!clock) {
    const own = (clock = stopwatch(() => performance.now(), () => !document.hidden));
    document.addEventListener("visibilitychange", own.turn);
  }
  return clock.now();
}

/** What the control room shows of a scene now. `view` is null until the server has answered. */
export function useShow(
  view: ControlRoomView | null,
  /** Whether a press on the scene's button is on its way. */
  isPressed: boolean,
  { scene, opening }: { scene: SceneNumber; opening: Opening },
): Stage {
  const known = useSyncExternalStore(onMemory, () => memory, () => nothingHeard);
  const calm = useCalm();
  // An object, so that a look at the clock counts even when the clock has stood still.
  const [look, setLook] = useState(() => ({ now: time() }));

  useEffect(() => {
    const now = time();
    remember(follow(memory, { view, pressed: isPressed ? scene : null }, now));
    setLook({ now });
  }, [view, isPressed, scene]);

  const { stage, wait } = stageOf(known, { scene, opening }, look.now, calm);
  useEffect(() => {
    if (wait === null) return;
    const again = () => setLook({ now: time() });
    const timer = document.hidden ? undefined : setTimeout(again, wait);
    document.addEventListener("visibilitychange", again);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", again);
    };
  }, [look, known, wait]);

  return stage;
}
