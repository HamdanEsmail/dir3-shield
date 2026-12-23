// The owner's mailbox, through IMAP. The inbox is opened for reading only, so nothing in it changes, and an email that
// the assistant has read stays unread. The one thing that is ever written is a draft.

import { ImapFlow } from "imapflow";

import type { Account } from "./settings.ts";

export interface Mailbox {
  /** The ids of the newest emails, the newest at the top. */
  newest(count: number): Promise<string[]>;
  /** The emails with these ids as they came, without those that are not there. */
  read(ids: readonly string[]): Promise<Letter[]>;
  /** Saves a message in the folder for drafts. */
  saveDraft(message: Uint8Array): Promise<void>;
}

/** An email as it came. Of one that is longer than 2 MB, only the beginning. */
export interface Letter {
  id: string;
  receivedAt: string;
  source: Uint8Array;
  isWhole: boolean;
}

/** Opens the mailbox, and closes it when `use` is done. */
export type WithMailbox = <T>(use: (mailbox: Mailbox) => Promise<T>) => Promise<T>;

/** The mailbox could not do it. The assistant hears the message, so it holds nothing that the server said. */
export class MailboxError extends Error {}

/** The text of an email stands before its attachments, so this is far more than a check needs. */
const LONGEST = 2 * 1024 * 1024;

export const mailboxOf =
  (account: Account): WithMailbox =>
  async (use) => {
    const client = clientFor(account);
    // Every call fails by itself when the connection breaks. Without a listener, the error would end the program.
    client.on("error", () => {});
    try {
      await client.connect();
    } catch (error) {
      throw new MailboxError(whyClosed(error, account));
    }
    try {
      return await use(open(client));
    } finally {
      await client.logout().catch(() => client.close());
    }
  };

function clientFor({ host, port, user, password }: Account): ImapFlow {
  const [secure, isHere] = [port === 993, ["localhost", "127.0.0.1", "::1"].includes(host)];
  return new ImapFlow({
    host,
    port,
    secure,
    // Over a network the password never goes out in the clear, whatever the server offers.
    ...(!secure && !isHere && { doSTARTTLS: true }),
    // A program on this computer that stands in for a mail service, like Proton Mail Bridge, signs for itself.
    ...(isHere && { tls: { rejectUnauthorized: false } }),
    auth: { user, pass: password },
    logger: false,
    disableAutoIdle: true,
    connectionTimeout: 15_000,
    greetingTimeout: 10_000,
    socketTimeout: 60_000,
  });
}

function whyClosed(error: unknown, { host, port }: Account): string {
  const { authenticationFailed } = error as { authenticationFailed?: boolean };
  return authenticationFailed
    ? `The mailbox did not open: ${host} refused the user name or the password.`
    : `The mailbox did not open: there is no safe connection to ${host}, port ${port}.`;
}

function open(client: ImapFlow): Mailbox {
  const inbox = () => client.mailboxOpen("INBOX", { readOnly: true });
  return {
    async newest(count) {
      const { exists, uidValidity } = await inbox();
      if (exists === 0) return [];
      const found = await client.fetchAll(`${Math.max(1, exists - count + 1)}:*`, { uid: true });
      return found.toSorted((a, b) => b.seq - a.seq).map(({ uid }) => `${uidValidity}-${uid}`);
    },

    async read(ids) {
      const { uidValidity } = await inbox();
      // A server that numbers its emails anew says so with another uidValidity. An old id then means nothing.
      const uids = ids.flatMap((id) => (id.startsWith(`${uidValidity}-`) ? [id.split("-")[1]] : []));
      const isEach = uids.every((uid) => /^\d{1,10}$/.test(uid));
      if (uids.length === 0 || !isEach) return [];
      const parts = { uid: true, internalDate: true, size: true, source: { maxLength: LONGEST } };
      const found = await client.fetchAll(uids.join(","), parts, { uid: true });
      return found.map(({ uid, internalDate, size, source }) => ({
        id: `${uidValidity}-${uid}`,
        // The server's own time. The one in the email is the sender's word.
        receivedAt: new Date(internalDate ?? 0).toISOString(),
        source: source ?? new Uint8Array(),
        isWhole: size !== undefined && size <= LONGEST,
      }));
    },

    async saveDraft(message) {
      const drafts = (await client.list()).find(({ specialUse }) => specialUse === "\\Drafts");
      if (!drafts) throw new MailboxError("Nothing was saved: this mailbox has no folder for drafts.");
      const saved = await client.append(drafts.path, message, ["\\Draft", "\\Seen"]);
      if (!saved) throw new MailboxError("Nothing was saved: the mailbox did not take the draft.");
    },
  };
}
