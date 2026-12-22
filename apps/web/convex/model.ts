// Claude: the stored answers, or calls within the day's budget.

import Anthropic from "@anthropic-ai/sdk";
import { liveAnswers } from "@dir3/assistant/live";
import { ModelUnavailable, recordedAnswers } from "@dir3/gate/model";
import type { AskModel, ModelAnswer, ModelRequest, Source } from "@dir3/gate/types";
import { answers } from "@dir3/scenes";
import { internal } from "./_generated/api";
import { type ActionCtx, env } from "./_generated/server";
import { ceilingMicroUsd, costMicroUsd, retried } from "./budget";
import type { Asker } from "./running";

const TIMEOUT_MS = 30_000;
/**
 * Bench lets the judge write 16,000 tokens. Here all of them would have to be set aside for every call, and few calls
 * would fit into a day. The longest of its 860 answers in the bench has 532. One that is cut off flags the text.
 */
const JUDGE_MAX_TOKENS = 1_500;

export function modelPort(ctx: ActionCtx, mode: Source, who: Asker): AskModel {
  return mode === "live" ? (request) => askClaude(ctx, who, asSent(request)) : recordedAnswers(answers);
}

/** The request as it goes out. Stored answers are found under the request that the gate makes, so that one stays. */
function asSent(request: ModelRequest): ModelRequest {
  if (request.purpose !== "judge") return request;
  return { ...request, body: { ...request.body, max_tokens: JUDGE_MAX_TOKENS } };
}

async function askClaude(ctx: ActionCtx, who: Asker, request: ModelRequest): Promise<ModelAnswer> {
  const { ANTHROPIC_API_KEY: apiKey, ANTHROPIC_BASE_URL: baseURL } = env;
  if (!apiKey) throw new ModelUnavailable("no_key");
  const reserved = ceilingMicroUsd(request);
  const spendId = await retried(() => ctx.runMutation(internal.budget.reserve, { ...who, microUsd: reserved }));
  if (!spendId) throw new ModelUnavailable("no_budget");
  /** When this fails, the books keep the most that the call can have cost, and the visitor still gets the answer. */
  const settle = (microUsd: number) =>
    retried(() => ctx.runMutation(internal.budget.settle, { spendId, reserved, microUsd })).catch(() => null);

  let isRefusedByStatus = false;
  const client = new Anthropic({
    apiKey,
    baseURL,
    maxRetries: 0, // nothing is set aside for a second try, and a visitor is waiting
    timeout: TIMEOUT_MS,
    logLevel: "off", // else ANTHROPIC_LOG could make it log a visitor's text
    fetch: async (url, init) => {
      const response = await fetch(url, init);
      isRefusedByStatus = response.status >= 400;
      return response;
    },
  });
  try {
    const answer = await liveAnswers(client)(request);
    const microUsd = costMicroUsd(request.purpose, answer.message.usage ?? {});
    if (microUsd !== null) await settle(microUsd);
    return answer;
  } catch (error) {
    // With an error status nothing was written, so nothing is paid. Without any answer nobody knows.
    if (isRefusedByStatus) await settle(0);
    throw error;
  }
}
