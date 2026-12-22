import type { SceneNumber } from "./types";

/** The scenes that can be played, as the top bar offers them, and under what address after the language. */
export const scenes: readonly { number: SceneNumber; path: string }[] = [
  { number: 1, path: "" },
  { number: 2, path: "/private-data" },
];

export const pathOf = (scene: SceneNumber): string => scenes.find(({ number }) => number === scene)!.path;
