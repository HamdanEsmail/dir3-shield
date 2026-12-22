// Claude: the stored answers, or calls within the day's budget.

import Anthropic from "@anthropic-ai/sdk";
import { ModelUnavailable, recordedAnswers } from "@dir3/gate/model";
import type { AskModel, ModelAnswer, ModelRequest, Source } from "@dir3/gate/types";
import { internal } from "./_generated/api";
import { type ActionCtx, env } from "./_generated/server";
import { costMicroUsd } from "./budget";
import { answers, liveAnswers } from "./temporary";

const TIMEOUT_MS = 30_000;

export function modelPort(ctx: ActionCtx, mode: Source): AskModel {
  return mode === "live" ? (request) => askClaude(ctx, request) : recordedAnswers(answers);
}

async function askClaude(ctx: ActionCtx, request: ModelRequest): Promise<ModelAnswer> {
  const { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_BASE_URL: baseURL } = env;
  if (!apiKey) throw new ModelUnavailable("no_key");
  const reservation = await ctx.runMutation(internal.budget.reserve, { purpose: request.purpose });
  if (!reservation) throw new ModelUnavailable("no_budget");

  // No second try: nothing is set aside for it, and a visitor is waiting.
  const ask = liveAnswers(new Anthropic({ apiKey, baseURL, maxRetries: 0, timeout: TIMEOUT_MS }));
  const answer = await ask(request); // when this fails, nobody knows what the call cost, and its ceiling stays
  const microUsd = costMicroUsd(request.purpose, answer.message.usage);
  if (microUsd !== null) await ctx.runMutation(internal.budget.settle, { ...reservation, microUsd });
  return answer;
}
