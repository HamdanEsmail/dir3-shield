// The text that the guard reads of an email, after the gate's clean-up. Every line of the input is a JSON object with
// `subject` and `body`, every line of the output the text of that email as a JSON string.
//
//   node scenes/tools/clean-texts.ts < emails.jsonl > texts.jsonl

import { readFileSync } from "node:fs";

// By its path: the workflow that runs this has no packages installed, and this file needs none.
import { cleanText, plainLineBreaks } from "../../packages/gate/src/text.ts";

for (const line of readFileSync(0, "utf8").split("\n").filter(Boolean)) {
  const { subject, body }: { subject: string; body: string } = JSON.parse(line);
  console.log(JSON.stringify(cleanText(`${plainLineBreaks(subject)}\n\n${plainLineBreaks(body)}`).text));
}
