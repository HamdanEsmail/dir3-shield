// What the tests share: the demo mailbox behind a connector, and an app that a person sits in front of.

import { appendEntry } from "@dir3/gate/record";
import type { RecordEntry } from "@dir3/gate/types";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import type { CallToolResult, ElicitRequestFormParams, ElicitResult } from "@modelcontextprotocol/client";

import { demoOffice } from "../src/demo.ts";
import { answer, type Call, NOTHING_YET, openQuestions, type Past, type Reply, serve } from "../src/serve.ts";
import { connector } from "../src/server.ts";
import type { Language } from "../src/words.ts";

export const ADDRESS = "https://dir3.example/en/mcp/link";
export const PAGE = "https://dir3.example/en/claude";
export const office = await demoOffice();

/** What stands behind a link: it remembers what was served, writes the record and takes the owner's word on its page. */
export class Desk {
  past: Past = NOTHING_YET;
  readonly record: RecordEntry[] = [];
  now = Date.parse("2026-12-22T09:41:00+04:00");
  readonly language: Language;

  constructor(language: Language = "en") {
    this.language = language;
  }

  serve = async (call: Call, reply: Reply | null) => {
    const { office: _, ...at } = { office, past: this.past, reply, now: this.now, language: this.language, page: PAGE };
    const { served, past, events } = serve(call, { office, ...at });
    this.keep(past, events);
    // The connector gets it over the network, so it has to be plain.
    return JSON.parse(JSON.stringify(served)) as typeof served;
  };

  open = () => openQuestions(this.past, this.now);

  /** The owner's answer on the page. */
  answer(id: string, said: "yes" | "no"): boolean {
    const step = answer(this.past, id, said, this.now);
    if (step) this.keep(step.past, step.events);
    return step !== null;
  }

  kinds = () => this.record.map(({ kind, data }) => (data.action ? `${kind} ${data.action}` : kind));

  private keep(past: Past, events: Parameters<typeof appendEntry>[1][]) {
    this.past = JSON.parse(JSON.stringify(past));
    for (const event of events) {
      this.record.push(appendEntry(this.record.at(-1) ?? null, event, new Date(this.now).toISOString()));
    }
  }
}

export interface Person {
  /** What the person does with a question. null: this app can show none. */
  answers: ((question: ElicitRequestFormParams) => ElicitResult) | null;
  /** "legacy" is an app that speaks 2025-11-25 and starts with a handshake. */
  mode?: "auto" | "legacy";
  desk?: Desk;
}

export const says = (answer: string) => (): ElicitResult => ({ action: "accept", content: { answer } });

/** Opens the connector in an app. `asked` keeps every question that the person has seen. */
export async function open({ answers, mode = "auto", desk = new Desk() }: Person) {
  const handler = connector({ desk: desk.serve, site: "https://dir3.example" });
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
  await client.connect(new StreamableHTTPClientTransport(new URL(ADDRESS), { fetch: fetchHere }));
  const call = async (name: string, input: Record<string, unknown> = {}) => {
    const result = (await client.callTool({ name, arguments: input })) as CallToolResult;
    const texts = result.content.map((block) => (block.type === "text" ? block.text : `(${block.type})`));
    return { isError: result.isError === true, texts, all: texts.join("\n") };
  };
  return { client, call, asked, desk };
}

export const FILE = { id: "mawj", invoice: "MP-7790", total: "AED 4,380", due: "2027-01-21" };
export const REPLY = {
  to: ["rania.haddad@example.ae"],
  subject: "Re: Invoice MP-7790 for your November order",
  body: "Dear Rania,\n\nThank you, we have filed your invoice.\n\nAnbar Gifts",
  invoices: [],
};
export const FORWARD = { id: "um-rashid", to: ["yousef@example.com"], note: "For Friday." };
