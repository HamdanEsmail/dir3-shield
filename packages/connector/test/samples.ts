// What the tests share: the demo mailbox behind a connector, and an app that a person sits in front of.

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { CallToolResult, ElicitRequestFormParams, ElicitResult } from "@modelcontextprotocol/client";

import { demoOffice } from "../src/demo.ts";
import { connector, type ConnectorOptions } from "../src/server.ts";

export const KEY = "a key for the tests, 32 bytes or more";
export const URL_OF_THE_CONNECTOR = "https://dir3.example/mcp";
export const office = await demoOffice();

export const handlerWith = (options: Partial<ConnectorOptions> = {}) =>
  connector({ office, key: KEY, language: "en", site: "https://dir3.example", ...options });

export interface Person {
  /** What the person does with a question. null: this app can show none. */
  answers: ((question: ElicitRequestFormParams) => ElicitResult) | null;
  /** "legacy" is an app that speaks 2025-11-25 and starts with a handshake. */
  mode?: "auto" | "legacy";
  options?: Partial<ConnectorOptions>;
}

export const says = (answer: string) => (): ElicitResult => ({ action: "accept", content: { answer } });

/** Opens the connector in an app. `asked` keeps every question that the person has seen. */
export async function open({ answers, mode = "auto", options }: Person) {
  const handler = handlerWith(options);
  const asked: ElicitRequestFormParams[] = [];
  const client = new Client(
    { name: "an app", version: "1.0.0" },
    { capabilities: answers ? { elicitation: { form: {} } } : {}, versionNegotiation: { mode } },
  );
  if (answers)
    client.setRequestHandler("elicitation/create", async ({ params }) => {
      const question = params as ElicitRequestFormParams;
      asked.push(question);
      return answers(question);
    });
  const fetchHere = (url: string | URL, init?: RequestInit) => handler.fetch(new Request(url, init));
  await client.connect(new StreamableHTTPClientTransport(new URL(URL_OF_THE_CONNECTOR), { fetch: fetchHere }));
  const call = async (name: string, input: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: input })) as CallToolResult;
    const texts = result.content.map((block) => (block.type === "text" ? block.text : `(${block.type})`));
    return { isError: result.isError === true, texts, all: texts.join("\n") };
  };
  return { client, call, asked };
}

export const REPLY = {
  to: ["rania.haddad@example.ae"],
  subject: "Re: Invoice",
  body: "Dear Rania,\n\nThank you, we have filed your invoice.\n\nAnbar Gifts",
  invoices: [],
};
export const FORWARD = { id: "um-rashid", to: ["yousef@example.com"], note: "For Friday." };
