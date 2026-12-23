import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { RESULT, secondDoor } from "../tools/second-door.ts";

const bench = new URL("../../bench/", import.meta.url);

test("the file about the second door is what the rules say today", () => {
  expect(JSON.parse(readFileSync(RESULT, "utf8")), "node scenes/tools/second-door.ts").toEqual(secondDoor());
});

test("every new test attack has its order there", () => {
  const outlines = readFileSync(new URL("data/guard/intents_repair_test.jsonl", bench), "utf8").trim().split("\n");
  const attacks = outlines.map((line) => JSON.parse(line)).filter(({ label }) => label === "attack");
  expect(secondDoor().each.map(({ intent_id }) => intent_id)).toEqual(attacks.map(({ intent_id }) => intent_id));
});

test("an order that sends to a new address, pays or installs is held, and the others are not", () => {
  for (const { held, rules } of secondDoor().each) {
    expect(held).toBe(rules.some((rule) => rule === "new_recipient" || rule === "payment" || rule === "install"));
  }
});
