"use client";

import { useSyncExternalStore } from "react";

/** A value that lasts as long as the site is open, not as long as a page shows it. A change of language opens a new page. */
export interface Store<T> {
  now(): T;
  set(next: T): void;
  watch(tell: () => void): () => void;
  /** What stands in the HTML that arrives. */
  start: T;
}

export function storeOf<T>(start: T): Store<T> {
  let value = start;
  const watchers = new Set<() => void>();
  return {
    now: () => value,
    set(next) {
      if (next === value) return;
      value = next;
      for (const tell of watchers) tell();
    },
    watch(tell) {
      watchers.add(tell);
      return () => void watchers.delete(tell);
    },
    start,
  };
}

export const useStore = <T>({ watch, now, start }: Store<T>): T => useSyncExternalStore(watch, now, () => start);
