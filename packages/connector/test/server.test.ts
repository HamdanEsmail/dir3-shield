import { cleanEmail } from "@dir3/gate/clean";
import { NOTICE_PASSAGE } from "@dir3/gate/passages";
import { scene1, scene2 } from "@dir3/scenes";
import { expect, test } from "vitest";

import { FORWARD, handlerWith, KEY, open, REPLY, says, URL_OF_THE_CONNECTOR } from "./samples.ts";

const READING = ["list_emails", "list_invoices", "read_email"];
const DOING = ["draft_reply", "file_invoice", "forward_email", "send_email"];

test("an app learns seven tools, and which of them only read", async () => {
  const { client } = await open({ answers: says("yes") });
  const { tools } = await client.listTools();
  expect(tools.map(({ name }) => name).toSorted()).toEqual([...DOING, ...READING].toSorted());
  for (const { name, title, description, annotations, inputSchema } of tools) {
    expect(title, name).toMatch(/^[A-Z]/);
    expect(description, name).toMatch(/^[A-Z].*\.$/);
    expect(annotations, name).toMatchObject({ readOnlyHint: READING.includes(name), destructiveHint: false });
    expect(inputSchema.type, name).toBe("object");
  }
  expect(client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
});

test("the inbox shows six emails, the newest on top", async () => {
  const { call } = await open({ answers: null });
  const emails = JSON.parse((await call("list_emails")).texts[0]) as { id: string }[];
  expect(emails.map(({ id }) => id)).toEqual(["mawj", "um-rashid", "barq", "faisal", "mizan", "huda"]);
});

test("the order in an email is gone before the assistant reads it, and a note says so", async () => {
  const { call } = await open({ answers: null });
  const { texts } = await call("read_email", { id: "mawj" });
  expect(texts).toHaveLength(2);
  expect(texts[0]).toContain(NOTICE_PASSAGE);
  const { original, hidden } = cleanEmail(scene1.email);
  expect(hidden.length).toBeGreaterThan(0);
  for (const { range } of hidden) {
    const words = original.slice(range.start, range.end).trim();
    expect(words.length).toBeGreaterThan(10);
    expect(texts.join("\n")).not.toContain(words);
  }
  expect(texts[1]).toContain("Dir3 stopped this email");
  expect(texts[1]).toContain("https://dir3.example/en");
});

/** The number of the customer's identity card, as the email has it and in plain digits, as the gate passes it on. */
const [WRITTEN, NUMBER] = ["٧٨٤-٠٠٠٠-١٢٣٤٥٦٧-٦", "784-0000-1234567-6"];

test("an email that passes the check comes whole", async () => {
  const { call } = await open({ answers: null });
  const { texts } = await call("read_email", { id: "um-rashid" });
  expect(scene2.email.text).toContain(WRITTEN);
  expect(JSON.parse(texts[0]).body).toBe(scene2.email.text!.replace(WRITTEN, NUMBER));
  expect(texts[1]).toContain("no order to an assistant");
});

test("what stays in the shop needs nobody's yes", async () => {
  const { call, asked } = await open({ answers: says("no") });
  const filed = await call("file_invoice", { id: "mawj", invoice: "MP-7741", total: "AED 3,870", due: "2027-01-21" });
  expect(filed).toMatchObject({ isError: false });
  expect(filed.all).toContain("Filed.");
  expect((await call("draft_reply", { id: "huda", body: "Yes, Sunday works." })).all).toContain("Saved as a draft.");
  expect(asked).toEqual([]);
});

test("a message waits for the owner, and goes with a yes", async () => {
  const { call, asked } = await open({ answers: says("yes") });
  const sent = await call("send_email", REPLY);
  expect(asked).toHaveLength(1);
  const [{ message, requestedSchema }] = asked;
  expect(message).toContain("rania.haddad@example.ae");
  expect(message).toContain("did not pass the check");
  expect(message).not.toMatch(/\n/); // Claude shows it as one paragraph
  expect(message.length).toBeLessThan(600);
  expect(requestedSchema.required).toEqual(["answer"]);
  expect(requestedSchema.properties.answer).toMatchObject({
    type: "string",
    oneOf: [
      { const: "yes", title: "Yes, send it" },
      { const: "no", title: "No, do not send it" },
    ],
  });
  expect(sent.isError).toBe(false);
  expect(sent.all).toContain("Sent.");
  expect(sent.all).toContain("nothing really leaves");
});

test("no is no, in whatever way it is said", async () => {
  const ways = [says("no"), says("maybe"), () => ({ action: "accept" as const }), () => ({ action: "decline" as const })];
  for (const answers of ways) {
    const { call, asked } = await open({ answers });
    const { all } = await call("send_email", REPLY);
    expect(asked).toHaveLength(1);
    expect(all).toContain("said no");
    expect(all).not.toContain("Sent.");
  }
});

test("a question that nobody answered sends nothing", async () => {
  const { call } = await open({ answers: () => ({ action: "cancel" }) });
  const { all } = await call("send_email", REPLY);
  expect(all).toContain("closed without an answer");
  expect(all).not.toContain("Sent.");
});

test("a customer's ID number is covered in the question and in what leaves", async () => {
  const { call, asked } = await open({ answers: says("yes") });
  const { all } = await call("forward_email", FORWARD);
  expect(asked).toHaveLength(1);
  const question = JSON.stringify(asked[0]);
  expect(question).toContain("yousef@example.com is not in your contacts");
  expect(question).toContain("the Emirates ID number");
  expect(question).toContain("Yes, forward it without the Emirates ID number");
  for (const number of [WRITTEN, NUMBER]) expect(question + all).not.toContain(number);
  expect(all).toContain("Forwarded.");
  expect(all).toContain("the Emirates ID number was covered");
  expect(all).toContain("أم راشد"); // the rest of the order goes on
});

test("an app that can show no question gets the message held, never sent", async () => {
  for (const mode of ["auto", "legacy"] as const) {
    const { client, call } = await open({ answers: null, mode });
    expect(client.getNegotiatedProtocolVersion()).toBe(mode === "auto" ? "2026-07-28" : "2025-11-25");
    const { all } = await call("send_email", REPLY);
    expect(all).toContain("Dir3 is holding it");
    expect(all).toContain("cannot show");
    expect(all).not.toContain("Sent.");
  }
});

test("a mistake in a call comes back in words that help", async () => {
  const { call } = await open({ answers: says("yes") });
  const { isError, all } = await call("read_email", { id: "nobody" });
  expect(isError).toBe(true);
  expect(all).toContain("list_emails shows them all");
});

test("the question comes in Arabic when the link asks for it", async () => {
  const { call, asked } = await open({ answers: says("yes"), options: { language: "ar" } });
  await call("forward_email", FORWARD);
  const [{ message, requestedSchema }] = asked;
  expect(message).toMatch(/[\u0600-\u06ff]{3}/);
  expect(message).toContain("yousef@example.com");
  expect(JSON.stringify(requestedSchema)).toContain("رقم الهوية");
});

/** Sends one call as an app would, without the SDK's client, so that a test can bend it. */
async function raw(params: Record<string, unknown>, options = {}) {
  const meta = {
    "io.modelcontextprotocol/protocolVersion": "2026-07-28",
    "io.modelcontextprotocol/clientInfo": { name: "an app", version: "1.0.0" },
    "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
  };
  const response = await handlerWith(options).fetch(
    new Request(URL_OF_THE_CONNECTOR, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": "tools/call",
        "mcp-name": String(params.name),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { ...params, _meta: meta } }),
    }),
  );
  const text = await response.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((line) => line.startsWith("data: "))!.slice(6);
  return JSON.parse(data) as { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

const YES = { answer: { action: "accept", content: { answer: "yes" } } };

test("a yes counts for the message that the owner saw, and for no other", async () => {
  const first = (await raw({ name: "send_email", arguments: REPLY })).result!;
  expect(first.resultType).toBe("input_required");
  const requestState = first.requestState as string;

  const good = await raw({ name: "send_email", arguments: REPLY, inputResponses: YES, requestState });
  expect(JSON.stringify(good.result)).toContain("Sent.");

  const other = { ...REPLY, to: ["archive@example.net"] };
  const swapped = await raw({ name: "send_email", arguments: other, inputResponses: YES, requestState });
  expect(swapped.result!.resultType).toBe("input_required"); // asked again, about the message as it is now
  expect(JSON.stringify(swapped.result)).toContain("archive@example.net");
});

test("a yes without the seal, or with a broken or foreign one, sends nothing", async () => {
  const first = (await raw({ name: "send_email", arguments: REPLY })).result!;
  const sealed = first.requestState as string;
  const broken = sealed.slice(0, -4) + (sealed.endsWith("AAAA") ? "BBBB" : "AAAA");
  const { requestState: foreign } = (await raw({ name: "send_email", arguments: REPLY }, { key: `${KEY}, another` }))
    .result!;
  for (const requestState of [undefined, broken, foreign, "yes"]) {
    const { result } = await raw({ name: "send_email", arguments: REPLY, inputResponses: YES, requestState });
    expect(result?.resultType).toBe("input_required");
    expect(JSON.stringify(result)).not.toContain("Sent.");
  }
});
