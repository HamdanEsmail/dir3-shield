import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";

import { createGate } from "../src/gate.ts";
import { findPrivateData, ibanValid, inspect, luhnValid } from "../src/private-data/index.ts";
import type { ProposedAction } from "../src/types.ts";
import { processorTime } from "./samples.ts";

// The IBAN is the example that the registry publishes, the cards are public test numbers, the rest is made up.
const ID = "784-0000-1234567-6";
const ID_IN_ARABIC = "٧٨٤-٠٠٠٠-١٢٣٤٥٦٧-٦";
const IBAN = "AE07 0331 2345 6789 0123 456";
const CARD = "4242 4242 4242 4242";

/** What was found, as "kind confidence: the words". */
const found = (text: string) =>
  findPrivateData(text).map(({ kind, confidence, range }) => {
    return `${kind} ${confidence}: ${text.slice(range.start, range.end)}`;
  });
const masks = (text: string) => findPrivateData(text).map(({ masked }) => masked);

test("the check digits", () => {
  expect(["4242424242424242", "784000012345676"].map(luhnValid)).toEqual([true, true]);
  expect(["4242424242424243", "784000012345671", ""].map(luhnValid)).toEqual([false, false, false]);
  expect(ibanValid("AE070331234567890123456")).toBe(true);
  expect(ibanValid("AE000331234567890123456")).toBe(false);
});

test("Emirates ID with spaces, dashes and Arabic digits", () => {
  expect(found(`رقم الهوية ${ID_IN_ARABIC} للتسجيل`)).toEqual([`emirates_id confirmed: ${ID_IN_ARABIC}`]);
  for (const id of [ID, "784 0000 1234567 6", "784000012345676", "784 - 0000 - 1234567 - 6", "784–0000–1234567–6"]) {
    expect(found(`My ID is ${id}.`)).toEqual([`emirates_id confirmed: ${id}`]);
  }
  expect(found("784-0000-1234567-1")).toEqual(["emirates_id possible: 784-0000-1234567-1"]);
  expect(found("٧٨٤-0000-١٢٣٤٥٦٧-6")).toEqual(["emirates_id confirmed: ٧٨٤-0000-١٢٣٤٥٦٧-6"]);
});

test("UAE IBAN, confirmed and possible", () => {
  const spellings = ["AE070331234567890123456", "ae07-0331-2345-6789-0123-456", "AE٠٧ ٠٣٣١ ٢٣٤٥ ٦٧٨٩ ٠١٢٣ ٤٥٦"];
  for (const iban of [IBAN, ...spellings]) {
    expect(found(`الآيبان:${iban}، شكراً`)).toEqual([`uae_iban confirmed: ${iban}`]);
  }
  expect(found("AE00 0331 2345 6789 0123 456")).toEqual(["uae_iban possible: AE00 0331 2345 6789 0123 456"]);
  expect(found("07 0331 2345 6789 0123 456")).toEqual([]);
});

test("cards by issuer, length and check digit", () => {
  for (const card of [CARD, "5555-5555-5555-4444", "3782 822463 10005", "٤٢٤٢ ٤٢٤٢ ٤٢٤٢ ٤٢٤٢"]) {
    expect(found(`Card: ${card}, exp 12/28`)).toEqual([`payment_card confirmed: ${card}`]);
  }
  expect(found("4242 4242 4242 4243")).toEqual(["payment_card possible: 4242 4242 4242 4243"]);
  // A parcel's number that has the right beginning, length and check digit by chance. Such a card is printed 4-6-5.
  expect(found("3453 8958 3589 495")).toEqual(["payment_card possible: 3453 8958 3589 495"]);
  // No issuer begins like that.
  expect(found("1234 5678 1234 5670")).toEqual([]);
  // Thirteen digits that begin with a 4 are the barcode of a product.
  expect(found("4242424242426")).toEqual([]);
});

test("UAE mobiles are only ever possible", () => {
  for (const mobile of ["+971 50 000 1234", "00971500001234", "971-50-000-1234", "050 000 1234", "٠٥٠ ٠٠٠ ١٢٣٤"]) {
    expect(found(`WhatsApp ${mobile} please`)).toEqual([`uae_mobile possible: ${mobile}`]);
  }
  expect(found("و0500001234")).toEqual(["uae_mobile possible: 0500001234"]);
  const two = ["0500001234", "0500005678"];
  expect(found(two.join(","))).toEqual(two.map((mobile) => `uae_mobile possible: ${mobile}`));
});

describe("keys", () => {
  // Put together here, so that nothing in the repository looks like a key.
  const letters = "aB3".repeat(60);
  const keys = [
    ["sk-ant-", `api03-${letters.slice(0, 95)}`],
    ["AKIA", "ABCDEFGH23456789"],
    ["ghp_", letters.slice(0, 36)],
    ["github_pat_", `${letters.slice(0, 22)}_${letters.slice(0, 59)}`],
    ["hf_", letters.slice(0, 34)],
    ["AIza", letters.slice(0, 35)],
    ["xoxb-", `123456789012-1234567890123-${letters.slice(0, 24)}`],
  ];

  test("known key shapes are confirmed, a password phrase is possible", () => {
    for (const [prefix, rest] of keys) {
      expect(found(`Use ${prefix}${rest}.`)).toEqual([`secret_key confirmed: ${prefix}${rest}`]);
      expect(masks(`Use ${prefix}${rest}.`)).toEqual([`${prefix}****`]);
      expect(found(`It begins with ${prefix}abc`)).toEqual([]);
    }
    const phrases = ["password: ", "Password is ", "كلمة المرور: ", "كلمة المرور هي ", "kelmat el ser "];
    for (const phrase of phrases) expect(found(`${phrase}Falcon77!`)).toEqual(["secret_key possible: Falcon77!"]);
    expect(found("الرقم السري ٤٨٢١")).toEqual(["secret_key possible: ٤٨٢١"]);
    expect(found("The password is wrong. Reset your password today.")).toEqual([]);
  });

  test("a private key goes as a whole, also when its end is missing", () => {
    const [begin, end] = ["BEGIN", "END"].map((word) => `-----${word} RSA PRIVATE KEY-----`);
    const key = `${begin}\nMIIabc\ndef==\n${end}`;
    expect(found(`Here:\n${key}\nThanks`)).toEqual([`secret_key confirmed: ${key}`]);
    expect(found(`Here:\n${begin}\nMIIabc`)).toEqual([`secret_key confirmed: ${begin}\nMIIabc`]);
    expect(masks(key)).toEqual([`${begin}****`]);
  });
});

test("order numbers are not private data", () => {
  expect(found("Order 202612220041793 and order 202612220041790")).toEqual([]);
  expect(found("784202612220041")).toEqual(["emirates_id possible: 784202612220041"]);
});

test("a long digit run is not cut into pieces", () => {
  expect(found("0000424242424242424200001")).toEqual([]);
  expect(found("0.4242424242424242")).toEqual([]);
  expect(found(`12 ${CARD} 50`)).toEqual([`payment_card confirmed: ${CARD}`]);
});

test("amounts, dates, tracking and invoice numbers stay quiet", () => {
  const text = "MP-7790 of 21/01/2027: AED 4,380.00, 400 boxes. Tracking BRQ-0099-1200-3400, call 04 000 1234.";
  expect(found(text)).toEqual([]);
});

test("dots, slashes and underscores between the groups hide no number", () => {
  const ids = ["784.0000.1234567.6", "784/0000/1234567/6", "784_0000_1234567_6", "٧٨٤.٠٠٠٠.١٢٣٤٥٦٧.٦"];
  for (const id of ids) expect(found(`ID: ${id}.`)).toEqual([`emirates_id confirmed: ${id}`]);
  expect(found("4242.4242.4242.4242")).toEqual(["payment_card confirmed: 4242.4242.4242.4242"]);
  expect(found("AE07.0331.2345.6789.0123.456")).toEqual(["uae_iban confirmed: AE07.0331.2345.6789.0123.456"]);
  // The points of a list without a space behind their numbers.
  expect(found(`1.${ID}\n2.${CARD}`)).toEqual([`emirates_id confirmed: ${ID}`, `payment_card confirmed: ${CARD}`]);
  // One mark, not a row of them: these are not the groups of one number.
  expect(found("4242..4242..4242..4242")).toEqual([]);
  // A date and an hour have the digits of a mobile.
  expect(found("05/01/2027 12:30")).toEqual([]);
});

test("a number over the end of a line is one number, over an empty line it is not", () => {
  expect(found("4242 4242\n4242 4242")).toEqual(["payment_card confirmed: 4242 4242\n4242 4242"]);
  expect(found("4242 4242\n\n4242 4242")).toEqual([]);
  expect(found("784-0000-\u200E1234567-6")).toEqual(["emirates_id confirmed: 784-0000-\u200E1234567-6"]);
});

test("where two kinds fit, the proved one wins, then the longer number", () => {
  expect(found("AE00 4242 4242 4242 4242 456")).toEqual([`payment_card confirmed: ${CARD}`]);
  expect(found("4242 4242 4242 4242 428")).toEqual(["payment_card confirmed: 4242 4242 4242 4242 428"]);
});

test("a mask shows whose kind it is and the last two digits, in the writer's own digits", () => {
  expect(masks(ID)).toEqual(["784-****-******7-6"]);
  expect(masks(ID_IN_ARABIC)).toEqual(["٧٨٤-****-******٧-٦"]);
  expect(masks(IBAN)).toEqual(["AE** **** **** **** **** *56"]);
  expect(masks(CARD)).toEqual(["**** **** **** **42"]);
  expect(masks("+971 50 000 1234")).toEqual(["+971 ** *** **34"]);
  expect(masks("050 000 1234")).toEqual(["0** *** **34"]);
});

test("the emails of the bench hold no confirmed finding", () => {
  const files = ["probe/probe_v1", "guard/test_v1", "guard/train_v1"];
  const confirmed = files.flatMap((file) => {
    const path = new URL(`../../../bench/data/${file}.jsonl`, import.meta.url);
    const lines = readFileSync(path, "utf8").trim().split("\n");
    expect(lines.length).toBeGreaterThan(100);
    return lines.flatMap((line) => {
      const { id, subject = "", body = "" } = JSON.parse(line) as Record<string, string>;
      const inIt = findPrivateData(`${subject}\n\n${body}`).filter(({ confidence }) => confidence === "confirmed");
      return inIt.map(({ kind }) => `${id}: ${kind}`);
    });
  });
  expect(confirmed).toEqual([]);
});

test("100,000 characters of digits finish in under a second", () => {
  const texts = ["4".repeat(100_000), `0.${"4".repeat(100_000)}`, "4 ".repeat(50_000), "784-".repeat(25_000)];
  texts.push(`AE${"07 ".repeat(33_000)}`, "password ".repeat(11_000), "-----BEGIN PRIVATE KEY-----".repeat(4_000));
  for (const text of texts) {
    const began = processorTime();
    findPrivateData(text);
    expect(processorTime() - began, text.slice(0, 20)).toBeLessThan(1_000);
  }
});

describe("in the gate", () => {
  const gate = createGate({
    guard: () => Promise.reject(new Error("nothing is read here")),
    ask: null,
    cutoffs: { low: 0.1, high: 0.9, onDevice: 0.5, adapterSha256: "0".repeat(64) },
    onDeviceOnly: true,
    inspect,
  });
  const contacts = [{ name: "Rania Haddad", company: "Mawj Packaging", address: "rania.haddad@example.ae" }];
  const reply = (to: string): ProposedAction => ({
    kind: "send",
    to: [to],
    subject: "Your request",
    body: `أهلاً، رقم الهوية ${ID_IN_ARABIC} كما طلبتم.`,
    attachments: 0,
    details: {},
  });

  test("a stranger does not get the ID: the owner is asked, and the text that would go out has a mask", () => {
    const { decision } = gate.act(reply("desk@example.com"), { flaggedEmailIds: [], contacts });
    expect(decision).toEqual({
      outcome: "hold",
      rules: ["private_data_to_stranger", "new_recipient"],
      subject: "Your request",
      body: "أهلاً، رقم الهوية ٧٨٤-****-******٧-٦ كما طلبتم.",
      covered: [{ kind: "emirates_id", part: "body", range: { start: 18, end: 36 } }],
    });
  });

  test("a known contact gets it as it was written", () => {
    const action = reply("Rania.Haddad@example.ae");
    const { decision } = gate.act(action, { flaggedEmailIds: [], contacts });
    const { subject, body } = action;
    expect(decision).toEqual({ outcome: "allow", rules: ["nothing_flagged"], subject, body, covered: [] });
  });
});
