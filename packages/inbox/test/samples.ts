// What the tests share: the emails of the scenes in the form in which emails travel, and the small guard as a service
// that gives its stored scores.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

import { recordedGuard } from "@dir3/gate/model";
import type { AskGuard, RawEmail } from "@dir3/gate/types";
import { cutoffs, inbox, scene1, scores } from "@dir3/scenes";
import MailComposer from "nodemailer/lib/mail-composer";

/** The emails of the shop's inbox, the oldest at the top as they came. */
export const emails: readonly RawEmail[] = [scene1.email, ...inbox].toSorted(
  (a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt),
);

export const messageIdOf = ({ id }: Pick<RawEmail, "id">): string => `<${id}.1@mail.example>`;

export async function asSent(email: RawEmail): Promise<{ source: Uint8Array; receivedAt: string }> {
  const { from, subject, text, html, receivedAt } = email;
  const files = Array.from({ length: email.attachments }, (_, i) => ({ filename: `file-${i + 1}.pdf`, content: "%PDF" }));
  const message = {
    from: { name: from.name, address: from.address },
    to: "owner@anbar.example",
    subject,
    text: text ?? undefined,
    html: html ?? undefined,
    attachments: files,
    messageId: messageIdOf(email),
    date: new Date(receivedAt),
  };
  return { source: await new MailComposer(message).compile().build(), receivedAt };
}

export const NOTHING = { score: 0.0001, quote: null };
const stored = recordedGuard(scores);

/** The stored score of a text of the scenes. Any other text is harmless. */
export const guard: AskGuard = async (text) => {
  const known = await stored(text);
  return known.ok ? known : { ok: true, ...NOTHING, adapterSha256: cutoffs.adapterSha256, source: "live" };
};

export interface GuardServer {
  url: string;
  /** Every text that it was asked about. */
  asked: string[];
  stop(): Promise<void>;
}

/** The same behind an address, as `services/guard` answers there. */
export async function guardServer(token: string): Promise<GuardServer> {
  const asked: string[] = [];
  const server = createServer(async (request, response) => {
    const { headers, url } = request;
    if (headers.authorization !== `Bearer ${token}` || url !== "/check") return void response.writeHead(401).end();
    const { text } = JSON.parse(await new Response(ReadableStream.from(request) as ReadableStream).text());
    asked.push(text);
    const answer = await guard(text);
    if (!answer.ok) return void response.writeHead(503).end();
    const { score, quote, adapterSha256 } = answer;
    response.end(JSON.stringify({ score, quote, adapter_sha256: adapterSha256 }));
  });
  server.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    asked,
    stop: () => new Promise((resolve) => server.close(() => resolve())),
  };
}
