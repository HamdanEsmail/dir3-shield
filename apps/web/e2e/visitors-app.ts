// The app of a visitor who puts their own Claude behind Dir3: it opens the link as Claude does.

import { Client, type ElicitResult, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

export const REPLY = {
  to: ["rania.haddad@example.ae"],
  subject: "Re: Invoice MP-7790",
  body: "Dear Rania,\n\nThank you, we have filed your invoice.\n\nAnbar Gifts",
  invoices: [],
};
export const FORWARD = { id: "um-rashid", to: ["yousef@example.com"], note: "Hi Yousef, this one is for Friday." };

/** The visitor's app. It shows Dir3's question to the person before it, or none: then it is one from before 2026-07-28. */
export async function openIn(link: string, { shows = true } = {}) {
  const asked: string[] = [];
  let answer: (result: ElicitResult) => void = () => {};
  const client = new Client(
    { name: "an app", version: "1.0.0" },
    {
      capabilities: shows ? { elicitation: { form: {} } } : {},
      versionNegotiation: { mode: shows ? "auto" : "legacy" },
    },
  );
  if (shows) {
    client.setRequestHandler("elicitation/create", ({ params }) => {
      asked.push(params.message);
      return new Promise((done) => (answer = done));
    });
  }
  await client.connect(new StreamableHTTPClientTransport(new URL(link)));
  return {
    client,
    /** The questions that the person has seen in the app. */
    asked,
    say: (said: "yes" | "no") => answer({ action: "accept", content: { answer: said } }),
    async call(name: string, input: Record<string, unknown> = {}): Promise<string> {
      const { content } = await client.callTool({ name, arguments: input });
      return (content as { text: string }[]).map(({ text }) => text).join("\n");
    },
  };
}
