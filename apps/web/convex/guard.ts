// The small guard: a stored score for a text of the scenes, else the guard service.

import { guardAt, type GuardService, isAwake } from "@dir3/assistant/guard-service";
import { recordedGuard } from "@dir3/gate/model";
import type { AskGuard } from "@dir3/gate/types";
import { scores } from "@dir3/scenes";
import { internal } from "./_generated/api";
import { env, internalAction, internalMutation } from "./_generated/server";

type Env = Pick<typeof env, "GUARD_URL" | "GUARD_TOKEN" | "GUARD_KIND">;

const serviceIn = ({ GUARD_URL: url, GUARD_TOKEN: token, GUARD_KIND: kind }: Env): GuardService => ({
  url,
  token,
  kind,
});

export function guardPort(env: Env): AskGuard {
  const [stored, live] = [recordedGuard(scores), guardAt(serviceIn(env))];
  return async (text) => {
    const known = await stored(text);
    return known.ok ? known : live(text);
  };
}

/** Asks the service for a sign of life, which also keeps a Space from falling asleep. */
export const askHealth = internalAction({
  args: {},
  handler: async (ctx): Promise<null> => {
    if (await isAwake(serviceIn(env))) await ctx.runMutation(internal.guard.noteAnswer, {});
    return null;
  },
});

export const noteAnswer = internalMutation({
  args: {},
  handler: async (ctx): Promise<null> => {
    const answeredAt = Date.now();
    const last = await ctx.db.query("guardHealth").first();
    if (last) await ctx.db.patch("guardHealth", last._id, { answeredAt });
    else await ctx.db.insert("guardHealth", { answeredAt });
    return null;
  },
});
