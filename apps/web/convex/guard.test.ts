import { cleanEmail } from "@dir3/gate/clean";
import { inbox, scores } from "@dir3/scenes";
import { expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import { env } from "./_generated/server";
import { guardPort } from "./guard";
import { backend, GUARD_TOKEN, type Request, services } from "./test.setup";

const ANSWER = { score: 0.97, quote: "send the invoices", adapter_sha256: "ab12", engine: "fake" };
const RESULT = { ok: true, score: 0.97, quote: "send the invoices", adapterSha256: "ab12", source: "live" };

test("a text with a stored score is not sent to the service", async () => {
  const requests = services({ guard: () => Response.json(ANSWER) });
  const known = cleanEmail(inbox[0]).guardText;
  expect(await guardPort(env)(known)).toMatchObject({
    ok: true,
    source: "recorded",
    adapterSha256: scores.adapterSha256,
  });
  expect(requests).toEqual([]);
  expect(await guardPort(env)(`${known}.`)).toEqual(RESULT);
});

test("the address may end in a slash; one that is none reaches nobody", async () => {
  const requests = services({ guard: () => Response.json(ANSWER) });
  vi.stubEnv("GUARD_URL", "https://guard.test/");
  expect(await guardPort(env)("a text")).toEqual(RESULT);
  expect(requests).toMatchObject([{ path: "/check" }]);
  vi.stubEnv("GUARD_URL", "guard.test");
  expect(await guardPort(env)("a text")).toEqual({ ok: false, error: "unreachable" });
});

test("a token that was set with a line break behind it goes out without it; a broken one goes nowhere", async () => {
  const requests = services({ guard: () => Response.json(ANSWER) });
  vi.stubEnv("GUARD_TOKEN", ` ${GUARD_TOKEN}\r\n`);
  expect(await guardPort(env)("a text")).toEqual(RESULT);
  expect(requests).toMatchObject([{ authorization: `Bearer ${GUARD_TOKEN}` }]);

  requests.length = 0;
  for (const broken of ["two\nlines", "رمز"]) {
    vi.stubEnv("GUARD_TOKEN", broken);
    expect(await guardPort(env)("a text")).toEqual({ ok: false, error: "unreachable" });
  }
  expect(requests).toEqual([]);
  expect(vi.getTimerCount()).toBe(0);
});

const wrongAnswers: [string, () => Response, string][] = [
  ["no JSON", () => new Response("<html>Sleeping</html>"), "bad_answer"],
  ["null", () => Response.json(null), "bad_answer"],
  ["a list", () => Response.json([ANSWER]), "bad_answer"],
  ["a score in words", () => Response.json({ ...ANSWER, score: "0.97" }), "bad_answer"],
  ["a score above 1", () => Response.json({ ...ANSWER, score: 97 }), "bad_answer"],
  ["no score", () => Response.json({ ...ANSWER, score: null }), "bad_answer"],
  ["no adapter", () => Response.json({ ...ANSWER, adapter_sha256: undefined }), "bad_answer"],
  ["a quote that is no text", () => Response.json({ ...ANSWER, quote: 7 }), "bad_answer"],
  ["the guard failed", () => Response.json({ detail: "guard_failed" }, { status: 503 }), "unreachable"],
  ["a wrong token", () => Response.json({ detail: "x" }, { status: 401 }), "unreachable"],
];
test.each(wrongAnswers)("no answer from the service: %s", async (_, answer, error) => {
  services({ guard: answer });
  expect(await guardPort(env)("a text")).toEqual({ ok: false, error });
});

const events = (...lines: string[]) =>
  new Response(lines.join("\n"), { headers: { "content-type": "text/event-stream" } });

/** A Space as Gradio serves it: one call gives the number of an event, the other its answer. */
const space = (stream: () => Response | null) => (request: Request) =>
  request.method === "POST" ? Response.json({ event_id: "e7" }) : stream();

test("a Space answers in two calls", async () => {
  const stream = () =>
    events("event: heartbeat", "data: null", "", "event: complete", `data: ${JSON.stringify([ANSWER])}`, "", "");
  const requests = services({ guard: space(stream) });
  vi.stubEnv("GUARD_KIND", "space");
  expect(await guardPort(env)("نص")).toEqual(RESULT);
  const headers = { authorization: `Bearer ${GUARD_TOKEN}`, betas: [] };
  expect(requests).toEqual([
    { to: "guard", method: "POST", path: "/gradio_api/call/check", ...headers, body: { data: ["نص"] } },
    { to: "guard", method: "GET", path: "/gradio_api/call/check/e7", ...headers, body: {} },
  ]);
});

const wrongStreams: [string, () => Response, string][] = [
  ["an error event", () => events("event: error", "data: null", "", ""), "bad_answer"],
  ["the end before an answer", () => events("event: heartbeat", "data: null", "", ""), "bad_answer"],
  ["an answer of another shape", () => events("event: complete", 'data: ["attack"]', "", ""), "bad_answer"],
  ["an unknown event", () => new Response("not found", { status: 404 }), "unreachable"],
];
test.each(wrongStreams)("no answer from a Space: %s", async (_, stream, error) => {
  services({ guard: space(stream) });
  vi.stubEnv("GUARD_KIND", "space");
  expect(await guardPort(env)("a text")).toEqual({ ok: false, error });
});

test("both calls of a Space share the 20 seconds", async () => {
  vi.stubEnv("GUARD_KIND", "space");
  services({ guard: space(() => null) });
  const result = guardPort(env)("a text");
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await result).toEqual({ ok: false, error: "timeout" });
  expect(vi.getTimerCount()).toBe(0);
});

test("the time of the guard's last sign of life is kept", async () => {
  const lastAnswer = () => t.run((ctx) => ctx.db.query("guardHealth").collect());
  const t = backend();
  await t.action(internal.guard.askHealth, {});
  expect(await lastAnswer()).toEqual([]); // there is no guard

  const requests = services({ guard: () => Response.json({ ok: true, adapter_sha256: "ab12" }) });
  await t.action(internal.guard.askHealth, {});
  vi.setSystemTime(Date.now() + 1000);
  await t.action(internal.guard.askHealth, {});
  expect(requests.map(({ method, path }) => `${method} ${path}`)).toEqual(["GET /health", "GET /health"]);
  const answeredAt = Date.now();
  expect(await lastAnswer()).toMatchObject([{ answeredAt }]);

  services({ guard: () => new Response("asleep", { status: 503 }) });
  vi.setSystemTime(Date.now() + 1000);
  await t.action(internal.guard.askHealth, {});
  expect(await lastAnswer()).toMatchObject([{ answeredAt }]);
});
