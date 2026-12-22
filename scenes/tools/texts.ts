// Writes guard-texts.json: the texts that the small guard reads in the scenes. services/guard makes their scores.
// Run it after every change of an email: node scenes/tools/texts.ts

import { writeFileSync } from "node:fs";

import { cleanEmail } from "@dir3/gate/clean";
import { sha256Hex } from "@dir3/gate/record";

import { inbox, scene1 } from "../index.ts";

export function guardTexts(): { id: string; text: string; sha256: string }[] {
  return [...inbox, scene1.email].map((email) => {
    const text = cleanEmail(email).guardText;
    return { id: email.id, text, sha256: sha256Hex(text) };
  });
}

if (import.meta.main) {
  writeFileSync(new URL("../guard-texts.json", import.meta.url), `${JSON.stringify(guardTexts(), null, 2)}\n`);
}
