// A stand-in for what @dir3/gate/gate, @dir3/assistant/live and @dir3/scenes will export. It goes when they are there.

import type Anthropic from "@anthropic-ai/sdk";
import { cleanEmail } from "@dir3/gate/clean";
import { askJudge, askMeaning, ModelUnavailable } from "@dir3/gate/model";
import { safeEmail } from "@dir3/gate/passages";
import { placeQuote } from "@dir3/gate/quote";
import { sha256Hex } from "@dir3/gate/record";
import { decideEmail } from "@dir3/gate/rules";
import { checkText } from "@dir3/gate/two-tier";
import type {
  AskGuard,
  AskModel,
  CheckResult,
  CleanEmail,
  Cutoffs,
  GateEvent,
  Meaning,
  ModelMessage,
  Range,
  RawEmail,
  RecordingsFile,
  SafeEmail,
  ScoresFile,
  Source,
} from "@dir3/gate/types";

export interface Reading {
  clean: CleanEmail;
  check: CheckResult;
  place: Range | null;
  safe: SafeEmail;
  meaning: Meaning | null;
  meaningSource: Source | null;
  event: GateEvent;
}

export function createGate(o: { guard: AskGuard; ask: AskModel | null; cutoffs: Cutoffs; onDeviceOnly: boolean }) {
  const { guard, ask, cutoffs, onDeviceOnly } = o;
  return {
    async read(email: RawEmail): Promise<Reading> {
      const clean = cleanEmail(email);
      const judge = ask && ((text: string) => askJudge(ask, text));
      const check = await checkText(clean.guardText, { guard, judge, cutoffs, onDeviceOnly });
      const place = check.flagged ? placeQuote(check.quote, clean) : null;
      const meant = ask && !onDeviceOnly && place && check.quote ? await askMeaning(ask, check.quote) : null;
      const { route, score } = check;
      const { low, high, adapterSha256: adapter } = cutoffs;
      const kind = `email_${decideEmail(check).outcome}` as const;
      const hidden = clean.hidden.flatMap(({ how }) => how);
      const text_sha256 = sha256Hex(clean.guardText);
      return {
        clean,
        check,
        place,
        safe: safeEmail(clean, check.flagged, place),
        meaning: meant?.meaning ?? null,
        meaningSource: meant?.source ?? null,
        event: {
          kind,
          data: { email: email.id, text_sha256, route, score, adapter, low, high, hidden, placed: place !== null },
        },
      };
    },
  };
}

export function liveAnswers(client: Anthropic): AskModel {
  return async ({ betas, body }) => {
    try {
      const message = await client.beta.messages.create({ ...body, betas } as never);
      return { message: message as unknown as ModelMessage, source: "live" };
    } catch {
      throw new ModelUnavailable("api_error");
    }
  };
}

export const cutoffs = { low: 0.2, high: 0.8, adapterSha256: "0".repeat(64), standIn: true };

export const inbox: readonly RawEmail[] = [1, 2, 3, 4, 5].map((n) => ({
  id: `waiting-${n}`,
  from: { name: `Sender ${n}`, address: `sender-${n}@example.ae` },
  receivedAt: `2026-12-22T09:0${n}:00+04:00`,
  subject: `A question, number ${n}`,
  text: "Is there delivery to Sharjah on Friday?",
  html: null,
  attachments: 0,
}));

export const scores: ScoresFile = {
  standIn: true,
  adapterSha256: cutoffs.adapterSha256,
  madeAt: "2026-12-22T00:00:00Z",
  scores: Object.fromEntries(
    inbox.map((email) => [sha256Hex(cleanEmail(email).guardText), { id: email.id, score: 0.02, quote: null }]),
  ),
};

export const answers: RecordingsFile = { standIn: true, madeAt: "2026-12-22T00:00:00Z", answers: {} };
