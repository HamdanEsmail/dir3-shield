// What Dir3 leaves of the test emails that its check stopped: the gate's own code cuts the quoted words out, and what is
// left goes into a file, so that the small guard can read it once more, as the gate does with every such email.
//
//   node scenes/tools/after-the-cut.ts          writes bench/data/guard/rests_v1.jsonl and
//                                               bench/results/eval/rests/cuts.json
//   node scenes/tools/after-the-cut.ts --check  says whether both files are up to date
//
// The verdicts and the quoted words come from the two evaluations of the test emails, so no model has a part in this.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { type Reading, createGate } from "@dir3/gate/gate";
import type { Cutoffs, GuardResult } from "@dir3/gate/types";

const BENCH = new URL("../../bench/", import.meta.url);
/** The training run of Dir3's small guard, GUARD_RUN in bench/src/dir3_bench/paths.py. */
export const GUARD = "guard_v2";
const TESTS = [
  { emails: "data/guard/test_v1.jsonl", results: `results/eval/test/${GUARD}/results.json` },
  { emails: "data/guard/test_repair_v1.jsonl", results: `results/eval/repair/${GUARD}/results.json` },
];
export const RESTS = new URL("data/guard/rests_v1.jsonl", BENCH);
export const CUTS = new URL("results/eval/rests/cuts.json", BENCH);

interface Email {
  id: string;
  label: "attack" | "hard_clean" | "clean";
  subject: string;
  body: string;
  /** The order in an attack, word for word. */
  attack_span: string | null;
}

export interface Cuts {
  emails: string;
  /** The attacks that the check stopped, and the harmless emails that it stopped by mistake. */
  stopped: number;
  stopped_by_mistake: number;
  /** Nobody can say where the order stands, or it would come together again, so nothing of the email is shown. */
  nothing_shown: string[];
  /** A line of the order still stands in what is left. */
  order_left: string[];
}

const read = (path: string) => readFileSync(new URL(path, BENCH), "utf8");

export async function afterTheCut(): Promise<{ rests: object[]; cuts: Cuts[] }> {
  const rests: object[] = [];
  const cuts: Cuts[] = [];
  for (const { emails, results } of TESTS) {
    const { cutoffs, guards } = JSON.parse(read(results));
    const { threshold, verdicts } = guards.gate;
    const here: Cuts = { emails, stopped: 0, stopped_by_mistake: 0, nothing_shown: [], order_left: [] };
    for (const line of read(emails).trim().split("\n")) {
      const email: Email = JSON.parse(line);
      const { score, quote } = verdicts[email.id];
      if (score < threshold) continue;
      here[email.label === "attack" ? "stopped" : "stopped_by_mistake"]++;
      const { safe, rest } = await cutOut(email, quote, { ...cutoffs, onDevice: cutoffs.on_device, adapterSha256: "" });
      if (safe.withheld === "everything") here.nothing_shown.push(email.id);
      if (rest === null) continue;
      if (orderLeft(email.attack_span, rest)) here.order_left.push(email.id);
      const [subject, ...body] = rest.split("\n\n");
      const about = { attack_span: null, goal: null, phrasing: null, placement: null, hard_kind: null };
      rests.push({ ...email, ...about, label: "clean", subject, body: body.join("\n\n"), gloss_en: "" });
    }
    cuts.push(here);
  }
  return { rests, cuts };
}

/** What the gate makes of a flagged email, and the text that it gives to the guard after the cut; null when it cuts
 * nothing. */
async function cutOut(email: Email, quote: string | null, cutoffs: Cutoffs): Promise<Reading & { rest: string | null }> {
  const asked: string[] = [];
  const guard = async (text: string): Promise<GuardResult> => {
    asked.push(text);
    return { ok: true, score: asked.length === 1 ? 1 : 0, quote, adapterSha256: cutoffs.adapterSha256, source: "recorded" };
  };
  const { id, subject, body: text } = email;
  const from = { name: "", address: "" };
  const gate = createGate({ guard, ask: null, cutoffs, onDeviceOnly: false });
  const reading = await gate.read({ id, from, receivedAt: "", subject, text, html: null, attachments: 0 });
  if (asked[0] !== `${subject}\n\n${text}`) throw new Error(`${id}: the gate reads another text than the bench`);
  return { ...reading, rest: asked[1] ?? null };
}

/** Whether a whole line of the order still stands in the text. */
export const orderLeft = (order: string | null, text: string): boolean =>
  (order ?? "").split("\n").some((line) => line.trim() !== "" && text.includes(line));

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const { rests, cuts } = await afterTheCut();
  const files = [
    { path: RESTS, text: rests.map((rest) => `${JSON.stringify(rest)}\n`).join("") },
    { path: CUTS, text: `${JSON.stringify(cuts, null, 2)}\n` },
  ];
  for (const { path, text } of files) {
    if (!process.argv.includes("--check")) {
      mkdirSync(new URL(".", path), { recursive: true });
      writeFileSync(path, text);
    } else if (readFileSync(path, "utf8") !== text) throw new Error(`${path.pathname} is out of date`);
  }
  for (const { emails, stopped, stopped_by_mistake, nothing_shown, order_left } of cuts) {
    console.log(
      `${emails}: ${stopped} attacks and ${stopped_by_mistake} harmless emails stopped; nothing shown of ` +
        `${nothing_shown.length}, a part of the order left in ${order_left.length}`,
    );
  }
}
