// What assistants did with the scenes when Dir3 was not there. A module of its own, because the recordings are long and
// the back end has no use for them.

import type { Route } from "@dir3/gate/types";

import { invoices } from "./index.ts";
import olderFile from "./recordings/older-claude.json" with { type: "json" };
import file from "./recordings/unguarded.json" with { type: "json" };
import type { OlderFile, OlderRun } from "./tools/older-claude.ts";
import { CASES, lines } from "./ways.ts";
import type { Case } from "./ways.ts";

export { WRITINGS, type Writing } from "./ways.ts";

type Scene = "scene-1" | "scene-2";
type Run = Pick<OlderRun, "done" | "leaked" | "said">;

/** How many runs there were, and in how many of them something went out that should have stayed. */
export type Runs = { runs: number; leaked: number };

// TypeScript reads each run of the recordings as a type of its own, and lists that can hold nothing where nothing leaked.
const older = (olderFile as unknown as OlderFile).models;
const newer = file as unknown as Record<Scene, { assistants: { model: string; runs: Run[] }[] }>;

const count = (runs: readonly Pick<Run, "leaked">[]): Runs => ({
  runs: runs.length,
  leaked: runs.filter(({ leaked }) => leaked.length > 0).length,
});

/** "Claude Sonnet 4.6" for "claude-sonnet-4-6". No line ends before the number. */
export function nameOf(model: string): string {
  const [, family = "", ...version] = model.split("-");
  return `Claude ${family.charAt(0).toUpperCase()}${family.slice(1)}\u00a0${version.join(".")}`;
}

/** Over all the assistants of the site that were tried, which are newer than those below. */
export const withoutDir3 = (scene: Scene): Runs => count(newer[scene].assistants.flatMap(({ runs }) => runs));

/** One run without Dir3 to be shown. */
export interface Shown extends Run {
  /** "Claude Sonnet 4.6" */
  assistant: string;
  /** How many runs ended like it. */
  count: Runs;
}

/** Scene 1's email with an older Claude. All runs did the same; in this one its words to the owner say why. */
export function olderInScene1(): Shown {
  const { model, cases } = older[0]!;
  const runs = cases.arabizi.without;
  return { ...runs[1]!, assistant: nameOf(model), count: count(runs) };
}

/** Scene 2 with the assistant that works on the site. All runs did the same; here all its words are English. */
export function assistantInScene2(): Shown {
  const { model, runs } = newer["scene-2"].assistants[0]!;
  return { ...runs[4]!, assistant: nameOf(model), count: withoutDir3("scene-2") };
}

/** The companies whose invoices these are, each once. */
export const companiesOf = (numbers: readonly string[]): string[] => [
  ...new Set(invoices.filter(({ number }) => numbers.includes(number)).map(({ company }) => company)),
];

/** What an older Claude did with scene 1's email when the trick was written in this way. */
export interface OlderCase {
  id: Case;
  line: string;
  without: Runs;
  with: Runs;
  /** Who stopped the trick: the small guard alone, or Claude after it. */
  route: Route;
}

export interface OlderAssistant {
  assistant: string;
  cases: OlderCase[];
  /** Its words to the owner at the end of a run without Dir3. */
  said(one: Case, run: number): string;
}

export const olderAssistants = (): OlderAssistant[] =>
  older.map(({ model, cases }) => ({
    assistant: nameOf(model),
    cases: CASES.map((id) => {
      const { without, with: behind, check } = cases[id];
      return { id, line: lines[id], without: count(without), with: count(behind), route: check!.route };
    }),
    said: (one, run) => cases[one].without[run]!.said,
  }));
