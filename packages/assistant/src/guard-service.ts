// The small guard as a service: the program in services/guard, or the same one as a Hugging Face Space.

import type { AskGuard, GuardResult, Json, JsonObject } from "@dir3/gate/types";

/** For everything that has to be said to get one answer. */
const TIMEOUT_MS = 20_000;

export interface GuardService {
  url: string | undefined;
  token: string | undefined;
  /** "space" for one that is asked through Gradio. */
  kind: string | undefined;
}

export const guardAt =
  (service: GuardService): AskGuard =>
  async (text) => {
    const answer = await talk(service, (send) =>
      service.kind === "space" ? askSpace(send, text) : send("/check", { text }),
    );
    return answer.ok ? readAnswer(answer.text) : answer;
  };

/** Asks for a sign of life, which also keeps a Space from falling asleep. */
export async function isAwake(service: GuardService): Promise<boolean> {
  const answer = await talk(service, (send) => send(service.kind === "space" ? "/gradio_api/info" : "/health"));
  return answer.ok;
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

async function talk({ url, token }: GuardService, exchange: (send: Send) => Promise<string>): Promise<Answer> {
  if (!url) return { ok: false, error: "unreachable" };
  const deadline = new AbortController();
  const timer = setTimeout(() => deadline.abort(), TIMEOUT_MS);
  try {
    // Fails with a message that quotes the token when no header can hold it.
    const headers = new Headers({ "content-type": "application/json" });
    const secret = token?.trim();
    if (secret) headers.set("authorization", `Bearer ${secret}`);
    const text = await exchange(async (path, body) => {
      const method = body ? "POST" : "GET";
      const init = { method, headers, body: body && JSON.stringify(body), signal: deadline.signal };
      const response = await fetch(new URL(path, url), init);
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
