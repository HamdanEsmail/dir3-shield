/// <reference types="vite/client" />
// What the tests of the back end share. Importing it stops the clock and closes the network: only the services that a
// test makes up answer. Convex leaves out files with two dots in their name.

import rateLimiter from "@convex-dev/rate-limiter/test";
import type { JsonObject } from "@dir3/gate/types";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, vi } from "vitest";
import schema from "./schema";

/** Two visitors' keys, as a browser makes them. */
export const KEY = "3f9c0a7be1d24856a0c7f1b2938d4e65";
export const OTHER_KEY = "b81e02d6c5f74930a9e3d07c4f6218ab";

export const GUARD_TOKEN = "the guard's token";
export const CLAUDE_KEY = "Claude's key";

const VARIABLES = [
  "ANTHROPIC_API_KEY",
  "ANTHROPIC_BASE_URL",
  "GUARD_KIND",
  "GUARD_TOKEN",
  "GUARD_URL",
  "LIVE_ASSISTANT",
  "LIVE_BUDGET_USD_PER_DAY",
  "NEW_VISITORS_PER_MINUTE",
  "STEP_DELAY_MS",
];

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-22T09:41:00+04:00") });
  for (const name of VARIABLES) vi.stubEnv(name, undefined);
  services({});
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** An empty back end. A test may put a module of its own in the place of one. */
export function backend(modules: Record<string, () => Promise<unknown>> = {}) {
  const t = convexTest(schema, { ...import.meta.glob("./**/*.ts"), ...modules });
  rateLimiter.register(t);
  return t;
}

/** The id of a visitor's session. */
export const sessionOf = (t: ReturnType<typeof backend>, key: string) =>
  t.run(async (ctx) => {
    const sessions = await ctx.db.query("sessions").collect();
    return sessions.find((session) => session.key === key)!._id;
  });

export interface Request {
  to: "guard" | "claude";
  method: string;
  path: string;
  authorization: string | null;
  /** Anthropic's beta features that the request asks for. */
  betas: string[];
  body: JsonObject;
}

/** Answers a request, or never does (null). */
type Service = (request: Request) => Response | Promise<Response> | null;

/** Sets the services up, with their variables, and gives the list that every request to them goes into. */
export function services({ guard, claude }: { guard?: Service; claude?: Service }): Request[] {
  if (guard) {
    vi.stubEnv("GUARD_URL", "https://guard.test");
    vi.stubEnv("GUARD_TOKEN", GUARD_TOKEN);
  }
  if (claude) {
    vi.stubEnv("ANTHROPIC_API_KEY", CLAUDE_KEY);
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://claude.test");
  }
  const requests: Request[] = [];
  vi.stubGlobal("fetch", async (url: string | URL, init: RequestInit = {}): Promise<Response> => {
    const { hostname, pathname } = new URL(url);
    const service = { "guard.test": guard, "claude.test": claude }[hostname];
    if (!service) throw new TypeError(`no service at ${hostname}`);
    const headers = new Headers(init.headers);
    const request: Request = {
      to: hostname === "guard.test" ? "guard" : "claude",
      method: init.method ?? "GET",
      path: pathname,
      authorization: headers.get("authorization"),
      betas: headers.get("anthropic-beta")?.split(",") ?? [],
      body: typeof init.body === "string" ? JSON.parse(init.body) : {},
    };
    requests.push(request);
    const answer = service(request);
    if (answer) return answer;
    return new Promise((_, reject) => {
      init.signal?.addEventListener("abort", () => reject(init.signal?.reason));
    });
  });
  return requests;
}

/** A message from Claude whose text is this JSON. */
export function claudeSays(reply: JsonObject): Response {
  return Response.json({
    id: "msg_test",
    type: "message",
    role: "assistant",
    model: "claude-sonnet-5-5",
    content: [{ type: "text", text: JSON.stringify(reply) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 700, output_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  });
}
