// Asks Claude through Anthropic's client.

import type Anthropic from "@anthropic-ai/sdk";

import { ModelUnavailable } from "@dir3/gate/model";
import type { AskModel, JsonObject, ModelMessage, ModelRequest } from "@dir3/gate/types";

type Params = Anthropic.Beta.Messages.MessageCreateParamsNonStreaming;

/**
 * Whatever goes wrong becomes `api_error`, without the reason: an error of the client can quote the key, the address
 * or the text of the request, and none of these may get into a record or a log.
 */
export function liveAnswers(client: Anthropic): AskModel {
  return async ({ betas, body }: ModelRequest) => {
    // With an empty list, the client would send an empty header.
    const params = { ...body, ...(betas.length > 0 && { betas }) } as unknown as Params;
    let answer: unknown = null;
    try {
      answer = await client.beta.messages.create(params);
    } catch {
      // Told below, together with an answer that is no message.
    }
    if (!isMessage(answer)) throw new ModelUnavailable("api_error");
    const { id, model, content, stop_reason, usage } = answer;
    return { message: { id, model, content, stop_reason, usage: usage ?? {} }, source: "live" };
  };
}

/** The client passes on whatever came back, also the page of a proxy or nothing at all. */
function isMessage(answer: unknown): answer is ModelMessage {
  const { id, content } = (answer ?? {}) as JsonObject;
  return typeof id === "string" && Array.isArray(content);
}
