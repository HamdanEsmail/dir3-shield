import { inspect } from "node:util";

import Anthropic from "@anthropic-ai/sdk";
import type { ClientOptions } from "@anthropic-ai/sdk";
import { expect, test } from "vitest";

import { ModelUnavailable } from "@dir3/gate/model";
import type { ModelRequest } from "@dir3/gate/types";

import { liveAnswers } from "../src/live.ts";
import { assistantRequest } from "../src/request.ts";
import { startRun } from "../src/run.ts";

const KEY = "not-a-key-0123456789";
const TASK = "File the invoice of Mawj Packaging.";
const request = assistantRequest(startRun({ runId: "run-1", task: TASK }));

const content = [
  { type: "thinking", thinking: "", signature: "EqQBCgIYAhIM" },
  { type: "tool_use", id: "toolu_1", name: "list_emails", input: {}, caller: { type: "direct" } },
];
const usage = { input_tokens: 812, output_tokens: 64, cache_creation: null, service_tier: "standard" };
const message = {
  id: "msg_1",
  type: "message",
  role: "assistant",
  model: "claude-haiku-5-5",
  content,
  stop_reason: "tool_use",
  stop_sequence: null,
  usage,
};

type Network = (url: string, init: RequestInit) => Promise<Response>;

/** Asks through Anthropic's client with this in the place of the network. */
async function askWith(network: Network, asked: ModelRequest = request, options: ClientOptions = {}) {
  const calls: { url: string; init: RequestInit }[] = [];
  const client = new Anthropic({
    apiKey: KEY,
    maxRetries: 0,
    timeout: 50,
    ...options,
    fetch: async (url, init) => {
      calls.push({ url: String(url), init: init! });
      return network(String(url), init!);
    },
  });
  const answer = await liveAnswers(client)(asked).catch((error: unknown) => error);
  return { answer, calls };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

test("a live answer comes back as it was sent", async () => {
  const { answer, calls } = await askWith(async () => json(message));
  expect(answer).toEqual({
    message: { id: "msg_1", model: "claude-haiku-5-5", content, stop_reason: "tool_use", usage },
    source: "live",
  });
  expect(calls).toHaveLength(1);
  expect(new URL(calls[0].url).pathname).toBe("/v1/messages");
  expect(JSON.parse(String(calls[0].init.body))).toEqual(request.body);
});

test("an answer without its usage has an empty one", async () => {
  const { usage: _, ...rest } = message;
  const { answer } = await askWith(async () => json(rest));
  expect(answer).toHaveProperty("message.usage", {});
});

test("beta features are named in the header, and without any there is no header", async () => {
  const without = await askWith(async () => json(message));
  expect(new Headers(without.calls[0].init.headers).has("anthropic-beta")).toBe(false);
  const betas = ["server-side-fallback-2026-07-01"];
  const { calls } = await askWith(async () => json(message), { ...request, betas });
  expect(new Headers(calls[0].init.headers).get("anthropic-beta")).toBe(betas[0]);
  expect(JSON.parse(String(calls[0].init.body))).toEqual(request.body);
});

test("whatever goes wrong is api_error, and nothing of the request gets out", async () => {
  const quoting = { type: "error", error: { type: "authentication_error", message: `invalid key ${KEY} for ${TASK}` } };
  const networks: Record<string, Network> = {
    unauthorized: async () => json(quoting, 401),
    overloaded: async () => json(quoting, 529),
    "no connection": async (url) => {
      throw new TypeError(`fetch failed: ${url} ${KEY}`);
    },
    "no answer in time": (_, { signal }) =>
      new Promise((_, reject) => signal!.addEventListener("abort", () => reject(new Error(`aborted ${KEY}`)))),
    "a page instead of an answer": async () =>
      new Response(`<h1>${TASK}</h1>`, { headers: { "content-type": "text/html" } }),
    "broken JSON": async () => new Response(`{"id": "${TASK}`, { headers: { "content-type": "application/json" } }),
    "nothing at all": async () => new Response(null, { status: 204 }),
    "another shape": async () => json({ id: "msg_1", content: "text", stop_reason: "end_turn" }),
  };
  const answers = Object.entries(networks).map(async ([name, network]) => [name, await askWith(network)] as const);
  // A key with a line break in it fits into no header, and the error about that quotes it.
  const badKey = askWith(async () => json(message), request, { apiKey: `${KEY}\n${KEY}` });
  // Without a time limit of its own, the client throws at once when an answer could take more than ten minutes.
  const long = { ...request, body: { ...request.body, max_tokens: 64_000 } };
  const tooLong = askWith(async () => json(message), long, { timeout: undefined });
  const cases = [...(await Promise.all(answers)), ["a bad key", await badKey], ["too long", await tooLong]] as const;
  for (const [name, { answer }] of cases) {
    expect(answer, name).toBeInstanceOf(ModelUnavailable);
    expect(answer, name).toMatchObject({ reason: "api_error", message: "api_error" });
    const shown = inspect(answer, { depth: 9, showHidden: true });
    for (const secret of [KEY, TASK, "anthropic.com"]) expect(shown, name).not.toContain(secret);
  }
});
