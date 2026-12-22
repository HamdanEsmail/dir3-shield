// Claude: the stored answers, or calls within the day's budget.

import Anthropic from "@anthropic-ai/sdk";
import { liveAnswers } from "@dir3/assistant/live";
import { ModelUnavailable, recordedAnswers } from "@dir3/gate/model";
import type { AskModel, ModelAnswer, ModelRequest, Source } from "@dir3/gate/types";
import { answers } from "@dir3/scenes";
import { internal } from "./_generated/api";
import { type ActionCtx, env } from "./_generated/server";
import { costMicroUsd, retried } from "./budget";

const TIMEOUT_MS = 30_000;

export function modelPort(ctx: ActionCtx, mode: Source): AskModel {
  return mode === "live" ? (request) => askClaude(ctx, request) : recordedAnswers(answers);
}

async function askClaude(ctx: ActionCtx, request: ModelRequest): Promise<ModelAnswer> {
  const { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_BASE_URL: baseURL } = env;
  if (!apiKey) throw new ModelUnavailable("no_key");
  const { purpose } = request;
  const reservation = await retried(() => ctx.runMutation(internal.budget.reserve, { purpose }));
  if (!reservation) throw new ModelUnavailable("no_budget");

  // No second try: nothing is set aside for it, and a visitor is waiting.
  const ask = liveAnswers(new Anthropic({ apiKey, baseURL, maxRetries: 0, timeout: TIMEOUT_MS }));
  const answer = await ask(request); // when this fails, nobody knows what the call cost, and its ceiling stays
  const microUsd = costMicroUsd(purpose, answer.message.usage);
  if (microUsd !== null) await retried(() => ctx.runMutation(internal.budget.settle, { ...reservation, microUsd }));
  return answer;
}
