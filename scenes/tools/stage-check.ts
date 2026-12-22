// Says what still has to be done before scene 1 can be shown: npm run stage:check
// Files that were written by hand, requests without a stored answer, and cut-offs that are not the ones bench chose.

import { recordedAnswers, recordedGuard, requestKey } from "@dir3/gate/model";
import type { AskModel, Cutoffs, JsonObject, RecordingsFile, ScoresFile } from "@dir3/gate/types";

import bench from "../../bench/results/guard/cutoffs_v2.json" with { type: "json" };
import { answers, cutoffs, scores } from "../index.ts";
import { WAYS, playScene1 } from "./play.ts";
import { HOW_TO_SCORE, guardTexts, unscored } from "./texts.ts";

export interface StageFiles {
  answers: RecordingsFile;
  scores: ScoresFile;
  cutoffs: Cutoffs & { standIn: boolean };
  bench: { low: number; high: number; on_device: number; adapter_sha256: string };
}

/** What makes the real file. */
const MADE_BY = {
  answers: "the workflow scene-recordings",
  scores: "dir3-guard-scores in services/guard",
  cutoffs: "node scenes/tools/sync-cutoffs.ts",
};

export async function stageProblems({ answers, scores, cutoffs, bench }: StageFiles): Promise<string[]> {
  const problems = new Set<string>();
  for (const [name, { standIn }] of Object.entries({ answers, scores, cutoffs })) {
    const madeBy = MADE_BY[name as keyof typeof MADE_BY];
    if (standIn) problems.add(`scenes/recordings/${name}.json is a stand-in. The real one comes from ${madeBy}.`);
  }

  const missing = unscored(await guardTexts(recordedGuard(scores)), scores);
  if (missing.length > 0) problems.add(`The guard has no score for ${missing.join(", ")}. ${HOW_TO_SCORE}`);
  else for (const problem of await playProblems({ answers, scores, cutoffs })) problems.add(problem);

  const { low, high, on_device: onDevice, adapter_sha256: adapterSha256 } = bench;
  const differing = Object.entries({ low, high, onDevice, adapterSha256 }).filter(
    ([name, value]) => cutoffs[name as keyof Cutoffs] !== value,
  );
  if (differing.length > 0) {
    const names = differing.map(([name]) => name).join(", ");
    problems.add(`The cut-offs differ from bench/results/guard/cutoffs_v2.json in ${names}.`);
  }
  return [...problems];
}

/** What stands in the way of scene 1 when it plays from the stored files alone, in every way. */
async function playProblems({ answers, scores, cutoffs }: Omit<StageFiles, "bench">): Promise<Set<string>> {
  const problems = new Set<string>();
  const stored = recordedAnswers(answers);
  for (const way of WAYS) {
    let missing = false;
    const ask: AskModel = async (request) => {
      const key = requestKey(request);
      if (!(key in answers.answers)) {
        missing = true;
        const turn = (request.body.messages as JsonObject[]).filter(({ role }) => role === "assistant").length + 1;
        problems.add(`Scene 1 has no stored answer for ${request.purpose}, turn ${turn} (${key}).`);
      }
      return stored(request);
    };
    try {
      await playScene1({ guard: recordedGuard(scores), ask, cutoffs }, way);
    } catch (error) {
      // Without an answer the scene cannot come to its end. That is said already.
      if (!missing) problems.add(`Scene 1 does not play: ${error instanceof Error ? error.message : "unknown error"}.`);
    }
  }
  return problems;
}

export function stageReport(problems: readonly string[]): string {
  return problems.join("\n") || "no stand-ins; every request of scene 1 is recorded; cut-offs match";
}

if (import.meta.main) {
  const problems = await stageProblems({ answers, scores, cutoffs, bench });
  console.log(stageReport(problems));
  process.exitCode = problems.length > 0 ? 1 : 0;
}
