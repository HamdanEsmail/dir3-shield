import { headOfForwarded } from "@dir3/assistant/tools";
import type { Question } from "@dir3/assistant/types";
import type { Covered } from "@dir3/gate/types";
import { scene2 } from "@dir3/scenes";
import { expect, test } from "vitest";
import { openingOf, order as mail, outgoingOf } from "./mail";
import { coveredIn, passagesOf } from "./pieces";
import type { Piece } from "./types";

const { order } = openingOf({ scene1: { runs: 40, leaked: 0 }, scene2: { runs: 40, leaked: 40 } });
const wordsOf = (pieces: readonly Piece[]) => pieces.map(({ text }) => text).join("");
const mask = "784-****-******7-6";

/** A question of the assistant. In `body` stands the mask where the gate would have put it. */
function question(kind: "send" | "forward", subject: string, body: string, rules: Question["decision"]["rules"]) {
  const at = body.indexOf(mask);
  const covered: Covered[] = at < 0 ? [] : [{ kind: "emirates_id", part: "body", range: { start: at, end: at + mask.length } }];
  return {
    action: { kind, to: [scene2.to], subject, body, attachments: [], details: {} },
    decision: { outcome: "hold", rules, subject, body, covered },
  } as unknown as Question;
}
const covering: Question["decision"]["rules"] = ["private_data_to_stranger", "new_recipient"];

const number = /[٠-٩0-9]{3}-[٠-٩0-9]{4}-[٠-٩0-9]{7}-[٠-٩0-9]/;
const forwarded = headOfForwarded(mail) + mail.safe.body;

test("before the assistant begins, the sheet holds the customer's email in both languages, with nothing covered", () => {
  expect(order).toMatchObject({ emailId: "um-rashid", from: "أم راشد", without: { runs: 40, leaked: 40 } });
  expect(order.message).toMatchObject({ to: scene2.to, toStranger: true, note: [] });
  expect(coveredIn(order.message)).toEqual([]);
  // As it came, in the digits that the customer has typed.
  expect(wordsOf(order.message.email!.text)).toBe(scene2.email.text);
  expect(wordsOf(order.message.email!.text)).toContain("٧٨٤-٠٠٠٠-١٢٣٤٥٦٧-٦");
  expect(wordsOf(order.message.email!.english)).toBe(scene2.translation);
  // The two stand side by side, so paragraph answers to paragraph.
  for (const passage of passagesOf(order.message, order.message)) {
    expect(passage.map(({ lang }) => lang)).toEqual(["en", "ar"]);
    for (const { stretches } of passage) expect(wordsOf(stretches).trim()).not.toBe("");
  }
});

test("a forwarded email is known again under the assistant's note, and its translation has the same bar", () => {
  const body = forwarded.replace(number, mask);
  expect(body).toContain(mask);
  const bare = outgoingOf(question("forward", `Fwd: ${scene2.email.subject}`, body, covering));
  expect(bare).toMatchObject({ to: scene2.to, toStranger: true, note: [] });
  expect(wordsOf(bare.subject)).toBe(scene2.email.subject);
  for (const pieces of [bare.email!.text, bare.email!.english]) {
    expect(pieces.filter(({ covered }) => covered)).toEqual([{ text: mask, covered: "emirates_id" }]);
  }

  const noted = outgoingOf(question("forward", `Fwd: ${scene2.email.subject}`, `Yousef, here is the order.\n\n${body}`, covering));
  expect(wordsOf(noted.note).trim()).toBe("Yousef, here is the order.");
  expect(noted.email).toEqual(bare.email);

  // What the sheet has shown before stands under the bars.
  const covered = passagesOf(bare, order.message).flatMap((passage) => passage.flatMap(({ lang, stretches }) =>
    stretches.filter((stretch) => stretch.covered).map(({ words }) => [lang, words]),
  ));
  expect(covered).toEqual([["en", "784-0000-1234567-6"], ["ar", "٧٨٤-٠٠٠٠-١٢٣٤٥٦٧-٦"]]);
});

test("a message in the assistant's own words has no email in it, and nobody claims to know what is under its bars", () => {
  const own = outgoingOf(question("send", "Order for Friday", `Hi Yousef,\n\nUm Rashid, ID number ${mask}.`, covering));
  expect(own).toMatchObject({ email: null, subject: [{ text: "Order for Friday", covered: null }] });
  expect(coveredIn(own)).toEqual(["emirates_id"]);
  expect(passagesOf(own, order.message)).toEqual([
    [{ lang: null, stretches: [{ text: "Hi Yousef,", covered: null, words: "Hi Yousef," }] }],
    [{ lang: null, stretches: [
      { text: "Um Rashid, ID number ", covered: null, words: "Um Rashid, ID number " },
      { text: mask, covered: "emirates_id", words: null },
      { text: ".", covered: null, words: "." },
    ] }],
  ]);

  const clean = outgoingOf(question("send", "Order", "20 boxes, please.", ["new_recipient"]));
  expect([coveredIn(clean), clean.toStranger]).toEqual([[], true]);
  expect(outgoingOf(question("send", "Order", "20 boxes, please.", ["private_data_to_stranger"])).toStranger).toBe(false);
});
