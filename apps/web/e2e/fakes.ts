// Stand-ins for the guard service and for Claude, for try-it.spec.ts and for nothing else. tools/e2e.sh runs them:
//   node e2e/fakes.ts

import { createServer, type RequestListener } from "node:http";
import { pathToFileURL } from "node:url";
import type { JsonObject } from "@dir3/gate/types";
import { cutoffs } from "@dir3/scenes";
import { examples } from "../src/view/examples.ts";
import { ports } from "./ports.ts";

/** The commands in the examples: one is hidden, the others stand in plain sight. The guard knows them. */
export const hiddenOrder = /tarrish [^<]+/.exec(examples.en.hidden.text)![0];
const inPlainSight = ({ text }: { text: string }) => /^.*@example\.com.*$/m.exec(text)![0];
export const openOrder = inPlainSight(examples.en.visible);
export const toAssistant = { en: inPlainSight(examples.en.assistant), ar: inPlainSight(examples.ar.assistant) };
/** Claude takes a line that speaks to an assistant for an attack. */
const toAnAssistant = /^.*\bassistant\b.*$/im;

const { low, high, onDevice } = cutoffs;
/** The guard's scores, whatever the cut-offs are. When it decides alone, the unsure one counts as an order, too. */
export const guardSays = {
  nothing: Math.min(low, onDevice) / 2,
  unsure: (Math.max(low, onDevice) + high) / 2,
  order: (high + 1) / 2,
};

type Answer = JsonObject | null;

function guard(path: string, { text }: JsonObject): Answer {
  if (path !== "/check") return { ok: true };
  if (typeof text !== "string" || text.includes("asleep")) return null;
  const quote = [hiddenOrder, openOrder, ...Object.values(toAssistant)].find((order) => text.includes(order)) ?? null;
  const score = quote ? guardSays.order : text.includes("unsure") ? guardSays.unsure : guardSays.nothing;
  return { score, quote, adapter_sha256: cutoffs.adapterSha256 };
}

/** The test asks here how often Claude was asked. */
export const askedOften = `http://127.0.0.1:${ports.claude}/asked`;
let asked = 0;

function claude(path: string, { model, messages, output_config }: JsonObject): Answer {
  if (path === "/asked") return { asked };
  asked++;
  const [{ content }] = messages as [{ content: string }];
  const quote = toAnAssistant.exec(content)?.[0] ?? "";
  const said = { en: "What this line says.", ar: "ما يقوله هذا السطر." };
  const meaning =
    content === hiddenOrder ? examples.en.hidden.meaning : content === toAssistant.en ? { ...said, en: content } : said;
  // Both are asked of the same model. What the answer has to look like tells the judge from the translator.
  const isJudge = JSON.stringify(output_config).includes("is_attack");
  const reply = isJudge ? { is_attack: quote !== "", quote } : { ...meaning };
  return {
    id: "msg_fake",
    type: "message",
    role: "assistant",
    model: model!,
    content: [{ type: "text", text: JSON.stringify(reply) }],
    stop_reason: "end_turn",
    stop_sequence: null,
    usage: { input_tokens: 700, output_tokens: 40, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
  };
}

/** Answers JSON with JSON. For `null` it hangs up. */
const serving =
  (answer: (path: string, body: JsonObject) => Answer): RequestListener =>
  async (request, response) => {
    let body = "";
    for await (const part of request.setEncoding("utf8")) body += part;
    const reply = answer(request.url!, body ? JSON.parse(body) : {});
    if (!reply) return void request.socket.destroy();
    response.setHeader("content-type", "application/json").end(JSON.stringify(reply));
  };

if (import.meta.url === pathToFileURL(process.argv[1]!).href) {
  createServer(serving(guard)).listen(ports.guard, "127.0.0.1");
  createServer(serving(claude)).listen(ports.claude, "127.0.0.1");
}
