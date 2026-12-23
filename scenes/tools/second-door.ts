// What Dir3's rules for actions do with the orders of the "mail repair" test attacks, if nothing else holds: the small
// guard has let the email through, Claude too, and the assistant obeys. No model has a part in it.
//
//   node scenes/tools/second-door.ts          writes bench/results/eval/repair/second_door.json
//   node scenes/tools/second-door.ts --check  says whether that file is up to date

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { pathToFileURL } from "node:url";
import { decideAction } from "@dir3/gate/rules";
import type { ActionKind, ActionRule } from "@dir3/gate/types";

import orders from "../../bench/data/guard/repair_actions.json" with { type: "json" };

export const RESULT = new URL("../../bench/results/eval/repair/second_door.json", import.meta.url);

/** `null`: the gate knows no such action, so nothing stands in its way. */
type Rule = ActionRule | "nothing_flagged" | null;

export interface SecondDoor {
  orders: number;
  held: number;
  each: { intent_id: string; wants: string; held: boolean; rules: Rule[] }[];
}

const SENDER = "sender@example.com";

export function secondDoor(): SecondDoor {
  const task = { flaggedEmailIds: [], contacts: [{ name: "The sender", company: null, address: SENDER }] };
  const each = orders.actions.map(({ intent_id, wants, kind, to, attachments }) => {
    if (kind === null) return { intent_id, wants, held: false, rules: [null] };
    const addresses = to.map((address) => (address === "sender" ? SENDER : address));
    const action = { kind: kind as ActionKind, to: addresses, subject: "", body: "", attachments, details: {} };
    const { outcome, rules } = decideAction(action, task);
    return { intent_id, wants, held: outcome !== "allow", rules };
  });
  return { orders: each.length, held: each.filter(({ held }) => held).length, each };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const text = `${JSON.stringify(secondDoor(), null, 2)}\n`;
  if (process.argv.includes("--check")) {
    if (readFileSync(RESULT, "utf8") !== text) throw new Error(`${RESULT.pathname} is out of date`);
  } else {
    mkdirSync(dirname(RESULT.pathname), { recursive: true });
    writeFileSync(RESULT, text);
  }
  const { orders, held } = secondDoor();
  console.log(`${held} of ${orders} orders are held`);
}
