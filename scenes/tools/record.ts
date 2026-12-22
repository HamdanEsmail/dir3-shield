// Stores every answer of Claude that the scenes need, so that they play without a key.
//   node scenes/tools/record.ts --live       asks Claude, with the key in ANTHROPIC_API_KEY
//   node scenes/tools/record.ts --stand-in   takes the answers from stand-in-turns.json, which were written by hand
// They go to recordings/answers.json, or to the file named after that. What Claude has said there before is kept as long
// as a scene needs it, so only what is new is asked. With --anew at the end everything is asked again.

import { writeFileSync } from "node:fs";

import Anthropic from "@anthropic-ai/sdk";

import { liveAnswers } from "@dir3/assistant/live";
import { recordedAnswers, recordedGuard, requestKey } from "@dir3/gate/model";
import type { AskGuard, AskModel, Cutoffs, JsonObject, RecordingsFile } from "@dir3/gate/types";

import { answers, cutoffs, scene2, scores } from "../index.ts";
import turnsFile from "../stand-in-turns.json" with { type: "json" };
import { SCENES, WAYS } from "./play.ts";
import type { Way } from "./play.ts";

export interface RecordOptions {
  guard: AskGuard;
  cutoffs: Cutoffs;
  /** Who answers while the owner's answer is this one. */
  askFor: (answer: Way["answer"]) => AskModel;
  standIn: boolean;
  /** What was said before. It counts only when it comes from the same kind of source. */
  known?: RecordingsFile;
  /** Hears how each play went. No email text is said. */
  say: (line: string) => void;
}

/** Plays every scene in every way. What two ways have in common is asked once. */
export async function recordScenes(options: RecordOptions): Promise<RecordingsFile> {
  const { guard, cutoffs, askFor, standIn, known, say } = options;
  const file: RecordingsFile = { standIn, madeAt: new Date().toISOString(), answers: {} };
  const before = known?.standIn === standIn ? known.answers : {};
  const stored = recordedAnswers(file);
  for (const [scene, play] of Object.entries(SCENES)) {
    for (const way of WAYS) {
      const source = askFor(way.answer);
      const ask: AskModel = async (request) => {
        const key = requestKey(request);
        file.answers[key] ??=
          before[key] ?? { purpose: request.purpose, scene, message: (await source(request)).message };
        return stored(request);
      };
      const { events } = await play({ guard, ask, cutoffs }, way);
      const kinds = events.map(({ kind }) => kind).join(", ");
      say(`${scene}, ${way.answer}, switch ${way.onDeviceOnly ? "on" : "off"}: ${kinds}`);
    }
  }
  const kept = Object.keys(file.answers).filter((key) => key in before).length;
  say(`${Object.keys(file.answers).length} answers, ${kept} of them kept from before`);
  return file;
}

type Turns = Record<"assistant", JsonObject[]> & Record<Way["answer"], JsonObject>;
const turns = turnsFile as unknown as Record<"judge" | "meaning", JsonObject> & Record<"scene-1" | "scene-2", Turns>;

/** Answers with the turns that were written by hand. The judge's is about the one text that holds its quote. */
export function standInAnswers(answer: Way["answer"]): AskModel {
  return async ({ purpose, body }) => {
    const messages = body.messages as JsonObject[];
    const turn = messages.filter(({ role }) => role === "assistant").length;
    const { assistant, [answer]: last } = turns[messages[0].content === scene2.task ? "scene-2" : "scene-1"];
    let block = assistant[turn] ?? last;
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

async function main([mode, ...more]: string[]): Promise<void> {
  const [path] = more.filter((arg) => arg !== "--anew");
  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (mode !== "--live" && mode !== "--stand-in") return stop("say how: --live or --stand-in");
  if (mode === "--live" && !apiKey) return stop("--live needs a key in ANTHROPIC_API_KEY");

  const live = mode === "--live" ? claude(apiKey!) : null;
  const askFor = live ? () => live.ask : standInAnswers;
  const say = (line: string) => console.log(line);
  try {
    const known = more.includes("--anew") ? undefined : answers;
    const file = await recordScenes({ guard: recordedGuard(scores), cutoffs, askFor, standIn: !live, known, say });
    writeFileSync(path ?? new URL("../recordings/answers.json", import.meta.url), `${JSON.stringify(file, null, 2)}\n`);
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
