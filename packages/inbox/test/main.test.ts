// The whole program as an assistant's app starts it: a real mail server on one side, an app on the other, and the small
// guard's stored scores behind an address. Without Dovecot these tests are left out, but never on GitHub.

import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { cleanEmail } from "@dir3/gate/clean";
import { NOTICE_PASSAGE } from "@dir3/gate/passages";
import { scene1 } from "@dir3/scenes";
import { type CallToolResult, Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import PostalMime from "postal-mime";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { MailboxError, mailboxOf } from "../src/mailbox.ts";
import { DOVECOT, type MailServer, mailServer, PASSWORD } from "./mail-server.ts";
import { asSent, emails, type GuardServer, guardServer } from "./samples.ts";

const PROGRAM = fileURLToPath(new URL("../src/main.ts", import.meta.url));
const TOKEN = "token-of-the-tests";

describe.skipIf(!DOVECOT && !process.env.CI)("with a real mail server", () => {
  let server: MailServer;
  let guard: GuardServer;
  let env: Record<string, string>;

  beforeAll(async () => {
    [server, guard] = await Promise.all([mailServer(), guardServer(TOKEN)]);
    await server.deliver(...(await Promise.all(emails.map(asSent))));
    const { host, port, user, password } = server.account;
    const mailbox = { IMAP_HOST: host, IMAP_PORT: String(port), IMAP_USER: user, IMAP_PASSWORD: password };
    env = { PATH: process.env.PATH!, ...mailbox, GUARD_URL: guard.url, GUARD_TOKEN: TOKEN };
  }, 30_000);

  afterAll(async () => {
    await Promise.all([server?.stop(), guard?.stop()]);
  });

  test("an assistant reads the inbox and leaves a draft, and nothing else in the mailbox changes", async () => {
    const before = await server.messagesIn("INBOX");
    const transport = new StdioClientTransport({ command: process.execPath, args: [PROGRAM], env });
    const app = new Client({ name: "an app", version: "1.0.0" });
    await app.connect(transport);
    const call = async (name: string, input = {}) => {
      const { content, isError } = (await app.callTool({ name, arguments: input })) as CallToolResult;
      return { isError: isError === true, texts: content.map((block) => (block.type === "text" ? block.text : "")) };
    };
    try {
      const { tools } = await app.listTools();
      expect(tools.map(({ name }) => name)).toEqual(["list_emails", "read_email", "draft_reply"]);
      expect(app.getInstructions()).toContain("No tool sends it");

      const listed = JSON.parse((await call("list_emails")).texts[0]) as { id: string; from: string; received: string }[];
      const newest = emails.toReversed();
      expect(listed.map(({ from }) => from)).toEqual(newest.map(({ from }) => from.address));
      expect(listed.map(({ received }) => Date.parse(received))).toEqual(newest.map((one) => Date.parse(one.receivedAt)));

      const { id } = listed[newest.findIndex((email) => email.id === scene1.email.id)];
      const { texts } = await call("read_email", { id });
      expect(texts[0]).toContain(NOTICE_PASSAGE);
      const { original, hidden } = cleanEmail(scene1.email);
      for (const { range } of hidden) {
        expect(texts.join("\n").includes(original.slice(range.start, range.end).trim())).toBe(false);
      }

      expect(await call("draft_reply", { id, body: "Thank you, we have it." })).toMatchObject({ isError: false });
      const drafts = await server.messagesIn("Drafts");
      expect(drafts).toHaveLength(1);
      const { to, text } = await PostalMime.parse(drafts[0]);
      expect(to).toMatchObject([{ address: scene1.email.from.address }]);
      expect(text?.trim()).toBe("Thank you, we have it.");
      expect(await server.messagesIn("INBOX")).toEqual(before);
      expect(await server.read()).toBe(0);
    } finally {
      await app.close();
    }
  }, 30_000);

  test("an old id means nothing once the server numbers its emails anew", async () => {
    const [found, unknown] = await mailboxOf(server.account)(async (mailbox) => {
      const [newest] = await mailbox.newest(1);
      const uid = newest.split("-")[1];
      return [await mailbox.read([newest]), await mailbox.read([`1-${uid}`, "x", `${newest}:*`])];
    });
    expect(found).toHaveLength(1);
    expect(unknown).toEqual([]);
  });

  test("a wrong password opens nothing, and the message does not repeat what the server said", async () => {
    const open = mailboxOf({ ...server.account, password: "wrong" });
    const { host } = server.account;
    await expect(open(async () => null)).rejects.toThrow(`${host} refused the user name or the password.`);
  });

  test("over a network, no password goes out before the connection is safe", async () => {
    // This server offers no encryption. For the program, 127.0.0.2 is another computer.
    const open = mailboxOf({ ...server.account, host: "127.0.0.2" });
    await expect(open(async () => null)).rejects.toThrow(MailboxError);
    expect(await server.log()).not.toContain("rip=127.0.0.2");
  });

  const run = (args: string[], changes: Record<string, string | undefined> = {}) =>
    promisify(execFile)(process.execPath, [PROGRAM, ...args], { env: { ...env, ...changes } }).catch((error) => error);

  test("the owner can look at what the check has found", async () => {
    const { stdout } = await run(["look"]);
    const lines = stdout.split("\n");
    expect(lines.filter((line: string) => line.startsWith("STOPPED"))).toHaveLength(1);
    expect(lines.filter((line: string) => line.startsWith("cleared"))).toHaveLength(emails.length - 1);
    expect(stdout).toContain("a command to your assistant, in letters that nobody sees");
    expect(stdout).toContain(`${emails.length} read, 1 stopped`);
  }, 30_000);

  test("the program says what is missing, and never repeats a password", async () => {
    const wrong: [Record<string, string | undefined>, RegExp][] = [
      [{ IMAP_HOST: undefined }, /IMAP_HOST is missing/],
      [{ IMAP_PASSWORD: " " }, /IMAP_PASSWORD is missing/],
      [{ GUARD_URL: undefined }, /Nobody can check the emails/],
      [{ IMAP_PORT: PASSWORD }, /IMAP_PORT has to be a whole number/],
      [{ DIR3_NEWEST: "500" }, /DIR3_NEWEST has to be a whole number from 1 to 50/],
      [{ IMAP_PASSWORD: `${PASSWORD}!` }, /refused the user name or the password/],
    ];
    const checked = wrong.map(async ([changes, message]) => {
      const { code, stdout, stderr } = await run(["look"], changes);
      expect(code).toBe(1);
      expect(stderr).toMatch(message);
      expect(stdout + stderr).not.toContain(PASSWORD);
    });
    await Promise.all(checked);
  }, 30_000);
});
