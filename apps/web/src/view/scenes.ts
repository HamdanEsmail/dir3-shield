import type { SceneNumber } from "./types";

/** The scenes that can be played, and under what address after the language. */
export const scenes: readonly { number: SceneNumber; path: string }[] = [
  { number: 1, path: "" },
  { number: 2, path: "/private-data" },
];

export const pathOf = (scene: SceneNumber): string => scenes.find(({ number }) => number === scene)!.path;

/** The three steps of a visit, as the top bar offers them: both scenes, and then an email of the visitor's own. */
export type StepNumber = SceneNumber | 3;
export const visit: readonly { number: StepNumber; path: string }[] = [...scenes, { number: 3, path: "/try" }];

/** The pages beside the visit. Their addresses are their names. */
export const pages = ["how", "evidence", "record", "claude"] as const;
