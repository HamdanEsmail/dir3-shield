#!/usr/bin/env node
// `dir3-inbox` serves an assistant's app until that closes it. `dir3-inbox look` shows the owner what the check of the
// newest emails has found.

import Anthropic from "@anthropic-ai/sdk";
import { guardAt } from "@dir3/assistant/guard-service";
import { liveAnswers } from "@dir3/assistant/live";
import { createGate } from "@dir3/gate/gate";
import { inspect } from "@dir3/gate/private-data";
import type { AskGuard } from "@dir3/gate/types";
import { cutoffs } from "@dir3/scenes";
import { serveStdio } from "@modelcontextprotocol/server/stdio";

import { createInbox, type Inbox } from "./inbox.ts";
import { table } from "./look.ts";
import { MailboxError, mailboxOf } from "./mailbox.ts";
import { serverFor } from "./server.ts";
import { type Settings, SettingsError, settingsFrom } from "./settings.ts";

const NO_GUARD: AskGuard = async () => ({ ok: false, error: "none" });

function inboxFor({ account, guard, anthropicKey, newest }: Settings): Inbox {
  const client = anthropicKey ? new Anthropic({ apiKey: anthropicKey, timeout: 60_000, logLevel: "off" }) : null;
  const gate = createGate({
    guard: guard ? guardAt(guard) : NO_GUARD,
    ask: client && liveAnswers(client),
    cutoffs,
    onDeviceOnly: client === null,
    inspect,
  });
  const from = account.user.includes("@") ? account.user : undefined;
  return createInbox({ withMailbox: mailboxOf(account), gate, newest, from });
}

try {
  const inbox = inboxFor(settingsFrom(process.env));
  if (process.argv[2] === "look") {
    const text = table(await inbox.look());
    // Connections that wait for more work would hold the program for some seconds.
    process.stdout.write(`${text}\n`, () => process.exit());
  } else {
    serveStdio(() => serverFor(inbox));
  }
} catch (error) {
  // The output belongs to the assistant's app, so this goes to where the app keeps the log.
  const isKnown = error instanceof SettingsError || error instanceof MailboxError;
  console.error(isKnown ? error.message : "Something went wrong with the mailbox. Try it again.");
  process.exitCode = 1;
}
