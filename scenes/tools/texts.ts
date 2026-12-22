// Writes guard-texts.json: the texts that the small guard reads in the scenes. Their scores are made in rounds, because
// what the guard reads last of an email depends on the words that it quoted from it before:
//   node scenes/tools/texts.ts [the file to write instead of guard-texts.json]
//   dir3-guard-scores in services/guard, which writes recordings/scores.json
//   node scenes/tools/texts.ts, which says whether a score is still missing

import { writeFileSync } from "node:fs";

import { cleanEmail } from "@dir3/gate/clean";
import { recordedGuard } from "@dir3/gate/model";
import { textLeft } from "@dir3/gate/passages";
import { placeQuote } from "@dir3/gate/quote";
import { sha256Hex } from "@dir3/gate/record";
import type { AskGuard, ScoresFile } from "@dir3/gate/types";

import { inbox, scene1, scores } from "../index.ts";

export const HOW_TO_SCORE =
  "Run node scenes/tools/texts.ts, then dir3-guard-scores in services/guard, then texts.ts again.";

export interface GuardText {
  id: string;
  text: string;
  sha256: string;
}

/** Every email as it came and, where that is another text, what is left of it without hidden and quoted words. */
export async function guardTexts(guard: AskGuard): Promise<GuardText[]> {
  const texts: GuardText[] = [];
  const add = (id: string, text: string) => texts.push({ id, text, sha256: sha256Hex(text) });
  for (const email of [...inbox, scene1.email]) {
    const clean = cleanEmail(email);
    add(email.id, clean.guardText);
    const answer = await guard(clean.guardText);
    const left = textLeft(clean, placeQuote(answer.ok ? answer.quote : null, clean));
    if (left !== clean.guardText) add(`${email.id}-rest`, left);
  }
  return texts;
}

/** The ids of the texts that nobody has scored yet. */
export function unscored(texts: readonly GuardText[], { scores }: ScoresFile): string[] {
  return texts.filter(({ sha256 }) => !(sha256 in scores)).map(({ id }) => id);
}

if (import.meta.main) {
  const texts = await guardTexts(recordedGuard(scores));
  const path = process.argv[2] ?? new URL("../guard-texts.json", import.meta.url);
  writeFileSync(path, `${JSON.stringify(texts, null, 2)}\n`);
  const missing = unscored(texts, scores).join(", ");
  if (missing) console.log(`No score yet for ${missing}. Run dir3-guard-scores in services/guard, then this again.`);
  else console.log(`${texts.length} texts, all with a score in scenes/recordings/scores.json`);
}
