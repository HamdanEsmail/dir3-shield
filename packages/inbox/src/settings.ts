// What the program is told by its environment. Nothing of it is written anywhere, and no message quotes a value.

import type { GuardService } from "@dir3/assistant/guard-service";

export interface Account {
  host: string;
  port: number;
  user: string;
  password: string;
}

export interface Settings {
  account: Account;
  /** The small guard and Claude check the emails, or one of the two alone. */
  guard: GuardService | null;
  anthropicKey: string | null;
  /** How many emails a list shows. */
  newest: number;
}

/** Something is missing, or it cannot be what it says. The message tells the owner what to do. */
export class SettingsError extends Error {}

export function settingsFrom(env: Record<string, string | undefined>): Settings {
  const [host, user, password] = ["IMAP_HOST", "IMAP_USER", "IMAP_PASSWORD"].map((name) => {
    const value = env[name]?.trim();
    if (!value) throw new SettingsError(`${name} is missing. The README of packages/inbox says what to put there.`);
    return value;
  });
  const url = env.GUARD_URL?.trim();
  const anthropicKey = env.ANTHROPIC_API_KEY?.trim() || null;
  if (!url && !anthropicKey) {
    throw new SettingsError("Nobody can check the emails: set ANTHROPIC_API_KEY, GUARD_URL or both.");
  }
  return {
    account: { host, user, password, port: numberIn(env, "IMAP_PORT", 993, 65_535) },
    guard: url ? { url, token: env.GUARD_TOKEN, kind: env.GUARD_KIND?.trim() } : null,
    anthropicKey,
    newest: numberIn(env, "DIR3_NEWEST", 10, 50),
  };
}

function numberIn(env: Record<string, string | undefined>, name: string, usual: number, most: number): number {
  const value = env[name]?.trim();
  if (!value) return usual;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > most) {
    throw new SettingsError(`${name} has to be a whole number from 1 to ${most}.`);
  }
  return number;
}
