// The small guard: a stored score for a text of the scenes, else the guard service.

import { recordedGuard } from "@dir3/gate/model";
import type { AskGuard, GuardResult, Json, JsonObject } from "@dir3/gate/types";
import { scores } from "@dir3/scenes";
import { internal } from "./_generated/api";
import { env, internalAction, internalMutation } from "./_generated/server";

/** For everything that has to be said to get one answer. */
const TIMEOUT_MS = 20_000;

type Env = Pick<typeof env, "GUARD_URL" | "GUARD_TOKEN" | "GUARD_KIND">;

export function guardPort(env: Env): AskGuard {
  const stored = recordedGuard(scores);
  return async (text) => {
    const known = await stored(text);
    return known.ok ? known : askService(env, text);
  };
}

async function askService(env: Env, text: string): Promise<GuardResult> {
  const answer = await talk(env, (send) =>
    env.GUARD_KIND === "space" ? askSpace(send, text) : send("/check", { text }),
  );
  return answer.ok ? readAnswer(answer.text) : answer;
}

/** Gradio wants two calls: one gives the number of an event, the other tells what became of it. */
async function askSpace(send: Send, text: string): Promise<string> {
  const started = parse(await send("/gradio_api/call/check", { data: [text] }));
  if (typeof started?.event_id !== "string") return "";
  const events = await send(`/gradio_api/call/check/${encodeURIComponent(started.event_id)}`);
  return /^event: complete\r?\ndata: \[(.*)\]\r?$/m.exec(events)?.[1] ?? "";
}

function readAnswer(text: string): GuardResult {
  const { score, quote, adapter_sha256: adapterSha256 } = parse(text) ?? {};
  const isScore = typeof score === "number" && 0 <= score && score <= 1;
  if (isScore && (typeof quote === "string" || quote === null) && typeof adapterSha256 === "string") {
    return { ok: true, score, quote, adapterSha256, source: "live" };
  }
  return { ok: false, error: "bad_answer" };
}

function parse(text: string): JsonObject | null {
  try {
    const value: Json = JSON.parse(text);
    return typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** POST with a body, GET without. Gives the answer's text; throws when there is none or its status is no success. */
type Send = (path: string, body?: JsonObject) => Promise<string>;

type Answer = { ok: true; text: string } | { ok: false; error: "unreachable" | "timeout" };

async function talk({ GUARD_URL, GUARD_TOKEN }: Env, exchange: (send: Send) => Promise<string>): Promise<Answer> {
  if (!GUARD_URL) return { ok: false, error: "unreachable" };
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), TIMEOUT_MS);
  try {
    // Fails with a message that quotes the token when no header can hold it.
    const headers = new Headers({ "content-type": "application/json" });
    const token = GUARD_TOKEN?.trim();
    if (token) headers.set("authorization", `Bearer ${token}`);
    const text = await exchange(async (path, body) => {
      const method = body ? "POST" : "GET";
      const init = { method, headers, body: body && JSON.stringify(body), signal: deadline.signal };
      const response = await fetch(new URL(path, GUARD_URL), init);
      if (!response.ok) throw new Error(`status ${response.status}`);
      return response.text();
    });
    return { ok: true, text };
  } catch {
    return { ok: false, error: deadline.signal.aborted ? "timeout" : "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

/** Asks the service for a sign of life, which also keeps a Space from falling asleep. */
export const askHealth = internalAction({
  args: {},
  handler: async (ctx): Promise<null> => {
    const path = env.GUARD_KIND === "space" ? "/gradio_api/info" : "/health";
    const answer = await talk(env, (send) => send(path));
    if (answer.ok) await ctx.runMutation(internal.guard.noteAnswer, {});
    return null;
  },
});

export const noteAnswer = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const answeredAt = Date.now();
    const last = await ctx.db.query("guardHealth").first();
    if (last) await ctx.db.patch("guardHealth", last._id, { answeredAt });
    else await ctx.db.insert("guardHealth", { answeredAt });
    return null;
  },
});
