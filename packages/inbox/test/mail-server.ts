// A real mail server for the tests: Dovecot, with one user and a folder of its own. It runs without any rights.

import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { chown, mkdir, mkdtemp, readdir, readFile, rename, rm, utimes, writeFile } from "node:fs/promises";
import { type AddressInfo, connect, createServer } from "node:net";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import type { Account } from "../src/settings.ts";

const PROGRAM = "/usr/sbin/dovecot";
/** Whether it is installed here: `apt-get install dovecot-imapd`. */
export const DOVECOT = existsSync(PROGRAM);
export const PASSWORD = "only-for-the-tests";

/** Dovecot reads no mail as root, so root gives itself the least of all users. */
const isRoot = process.getuid?.() === 0;
const [NOBODY, NOGROUP] = [65_534, 65_534];
/** The names of the user and of the group that the server runs as. It takes no number for the group. */
const names = () =>
  isRoot
    ? { user: "nobody", group: "nogroup" }
    : { user: userInfo().username, group: execFileSync("id", ["-gn"], { encoding: "utf8" }).trim() };

export interface MailServer {
  account: Account;
  /** Delivers emails to the inbox, the last one as the newest. */
  deliver(...messages: { source: Uint8Array | string; receivedAt: string }[]): Promise<void>;
  /** What lies in a folder, as it came. */
  messagesIn(folder: "INBOX" | "Drafts"): Promise<string[]>;
  /** How many emails of the inbox count as read. */
  read(): Promise<number>;
  log(): Promise<string>;
  stop(): Promise<void>;
}

export async function mailServer(): Promise<MailServer> {
  const home = await mkdtemp(join(tmpdir(), "dir3-mail-"));
  const port = await freePort();
  await writeFile(join(home, "dovecot.conf"), settings(home, port));
  for (const folder of ["base", "state", "mail", "mail/new", "mail/cur", "mail/tmp"]) await mkdir(join(home, folder));
  for (const folder of [".", "base", "state", "mail", "mail/new", "mail/cur", "mail/tmp"]) await give(join(home, folder));
  const rights = isRoot ? { uid: NOBODY, gid: NOGROUP } : {};
  const server = spawn(PROGRAM, ["-F", "-c", join(home, "dovecot.conf")], { ...rights, stdio: "ignore" });
  await answers(server, port);

  let delivered = 0;
  const log = () => readFile(join(home, "dovecot.log"), "utf8");
  return {
    account: { host: "127.0.0.1", port, user: "owner@anbar.example", password: PASSWORD },
    async deliver(...messages) {
      for (const { source, receivedAt } of messages) {
        const name = `${1_800_000_000 + ++delivered}.M1P1.test`;
        const [half, whole] = [join(home, "mail/tmp", name), join(home, "mail/new", name)];
        await writeFile(half, source);
        await utimes(half, new Date(), new Date(receivedAt));
        await give(half);
        await rename(half, whole);
      }
    },
    async messagesIn(folder) {
      const path = join(home, "mail", folder === "INBOX" ? "" : `.${folder}`);
      const names = await Promise.all(["new", "cur"].map(async (part) => [part, await readdir(join(path, part))] as const));
      const files = names.flatMap(([part, all]) => all.map((name) => join(path, part, name)));
      return Promise.all(files.toSorted().map((file) => readFile(file, "utf8")));
    },
    read: async () => (await readdir(join(home, "mail/cur"))).filter((name) => /:2,.*S/.test(name)).length,
    log,
    async stop() {
      const isOver = new Promise((resolve) => server.once("exit", resolve));
      server.kill();
      await isOver;
      await rm(home, { recursive: true, force: true });
    },
  };
}

const give = async (path: string): Promise<void> => (isRoot ? chown(path, NOBODY, NOGROUP) : undefined);

/** 127.0.0.2 is this computer, too, but a program that knows only 127.0.0.1 as such takes it for another one. */
const settings = (home: string, port: number, { user, group } = names()) => `
base_dir = ${home}/base
state_dir = ${home}/state
log_path = ${home}/dovecot.log
protocols = imap
ssl = no
disable_plaintext_auth = no
auth_failure_delay = 0
default_internal_user = ${user}
default_internal_group = ${group}
default_login_user = ${user}
mail_location = maildir:${home}/mail
passdb {
  driver = static
  args = password=${PASSWORD}
}
userdb {
  driver = static
  args = uid=${user} gid=${group} home=${home}
}
namespace inbox {
  inbox = yes
  mailbox Drafts {
    special_use = \\Drafts
    auto = create
  }
}
service anvil {
  chroot =
  unix_listener anvil-auth-penalty {
    mode = 0
  }
}
service imap-login {
  chroot =
  inet_listener imap {
    address = 127.0.0.1, 127.0.0.2
    port = ${port}
  }
  inet_listener imaps {
    port = 0
  }
}
`;

async function freePort(): Promise<number> {
  const server = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function answers(server: ChildProcess, port: number): Promise<void> {
  let trouble: Error | null = null;
  server.once("error", (error) => (trouble = error));
  for (let tries = 0; tries < 100; tries++) {
    if (trouble) throw new Error("Dovecot did not start", { cause: trouble });
    if (server.exitCode !== null) throw new Error(`Dovecot did not start, code ${server.exitCode}`);
    const isUp = await new Promise<boolean>((resolve) => {
      const socket = connect(port, "127.0.0.1", () => socket.end(() => resolve(true)));
      socket.once("error", () => resolve(false));
    });
    if (isUp) return;
    await sleep(50);
  }
  throw new Error("Dovecot does not answer");
}
