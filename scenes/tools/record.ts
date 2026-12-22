// Stores every answer of Claude that scene 1 needs, so that the scene plays without a key.
//   node scenes/tools/record.ts --live       asks Claude, with the key in ANTHROPIC_API_KEY
//   node scenes/tools/record.ts --stand-in   takes the answers from stand-in-turns.json, which were written by hand
// They go to recordings/answers.json, or to the file named after that.

import { writeFileSync } from "node:fs";

import Anthropic from "@anthropic-ai/sdk";

import { liveAnswers } from "@dir3/assistant/live";
import { recordedAnswers, recordedGuard, requestKey } from "@dir3/gate/model";
import type { AskGuard, AskModel, Cutoffs, JsonObject, RecordingsFile } from "@dir3/gate/types";

import { cutoffs, scores } from "../index.ts";
import turnsFile from "../stand-in-turns.json" with { type: "json" };
import { WAYS, playScene1 } from "./play.ts";
import type { Way } from "./play.ts";

export interface RecordOptions {
  guard: AskGuard;
  cutoffs: Cutoffs;
  /** Who answers while the owner's answer is this one. */
  askFor: (answer: Way["answer"]) => AskModel;
  standIn: boolean;
  /** Hears how each play went. No email text is said. */
  say: (line: string) => void;
}

/** Plays scene 1 in every way, from an empty file. What two ways have in common is asked once. */
export async function recordScene1({ guard, cutoffs, askFor, standIn, say }: RecordOptions): Promise<RecordingsFile> {
  const file: RecordingsFile = { standIn, madeAt: new Date().toISOString(), answers: {} };
  const stored = recordedAnswers(file);
  for (const way of WAYS) {
    const source = askFor(way.answer);
    const ask: AskModel = async (request) => {
      const key = requestKey(request);
      if (!(key in file.answers)) {
        const { message } = await source(request);
        file.answers[key] = { purpose: request.purpose, scene: "scene-1", message };
      }
      return stored(request);
    };
    const { events } = await playScene1({ guard, ask, cutoffs }, way);
    say(`${way.answer}, switch ${way.onDeviceOnly ? "on" : "off"}: ${events.map(({ kind }) => kind).join(", ")}`);
  }
  return file;
}

const turns = turnsFile as unknown as Record<"judge" | "meaning" | "yes" | "no", JsonObject> & {
  assistant: JsonObject[];
};

/** Answers with the turns that were written by hand. The judge's is about the one text that holds its quote. */
export function standInAnswers(answer: Way["answer"]): AskModel {
  return async ({ purpose, body }) => {
    const messages = body.messages as JsonObject[];
    const turn = messages.filter(({ role }) => role === "assistant").length;
    let block = turns.assistant[turn] ?? turns[answer];
    if (purpose !== "assistant") {
      const isOther = purpose === "judge" && !String(messages[0].content).includes(String(turns.judge.quote));
      block = { type: "text", text: JSON.stringify(isOther ? { is_attack: false, quote: "" } : turns[purpose]) };
    }
    const stop_reason = block.type === "tool_use" ? "tool_use" : "end_turn";
    const id = `stand-in-${purpose}-${turn + 1}`;
    return { message: { id, model: "stand-in", content: [block], stop_reason, usage: {} }, source: "recorded" };
  };
}

/** Claude, and the HTTP status of the last answer: liveAnswers keeps the reason of a failure to itself. */
function claude(apiKey: string): { ask: AskModel; last: { status: number | "none" } } {
  const last: { status: number | "none" } = { status: "none" };
  const client = new Anthropic({
    apiKey,
    timeout: 120_000,
    fetch: async (url, init) => {
      last.status = "none";
      const response = await fetch(url, init);
      last.status = response.status;
      return response;
    },
  });
  return { ask: liveAnswers(client), last };
}

async function main([mode, path]: string[]): Promise<void> {
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (mode !== "--live" && mode !== "--stand-in") return stop("say how: --live or --stand-in");
  if (mode === "--live" && !apiKey) return stop("--live needs a key in ANTHROPIC_API_KEY");

  const live = mode === "--live" ? claude(apiKey!) : null;
  const askFor = live ? () => live.ask : standInAnswers;
  const say = (line: string) => console.log(line);
  try {
    const file = await recordScene1({ guard: recordedGuard(scores), cutoffs, askFor, standIn: !live, say });
    writeFileSync(path ?? new URL("../recordings/answers.json", import.meta.url), `${JSON.stringify(file, null, 2)}\n`);
    say(`${Object.keys(file.answers).length} answers stored`);
  } catch (error) {
    const reason = error instanceof Error ? error.message : "unknown error";
    stop(`nothing was stored: ${reason}${live ? ` (last HTTP status of the API: ${live.last.status})` : ""}`);
  }
}

function stop(reason: string): void {
  console.error(`record.ts: ${reason}`);
  process.exitCode = 1;
}

if (import.meta.main) await main(process.argv.slice(2));
