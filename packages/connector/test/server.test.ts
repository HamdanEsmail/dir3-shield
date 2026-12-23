import { cleanEmail } from "@dir3/gate/clean";
import { NOTICE_PASSAGE } from "@dir3/gate/passages";
import { verifyChain } from "@dir3/gate/record";
import { scene1, scene2 } from "@dir3/scenes";
import { describe, expect, test } from "vitest";

import { connector } from "../src/server.ts";
import { ADDRESS, Desk, FILE, FORWARD, open, PAGE, REPLY, says } from "./samples.ts";

const READING = ["list_emails", "list_invoices", "read_email"];
const DOING = ["draft_reply", "file_invoice", "forward_email", "send_email"];
const MINUTE = 60_000;

/** The number of the customer's identity card, as the email has it and in plain digits, as the gate passes it on. */
const [WRITTEN, NUMBER] = ["٧٨٤-٠٠٠٠-١٢٣٤٥٦٧-٦", "784-0000-1234567-6"];

/** The numbers of all invoices on file, the shop's own and those that the assistant has filed. */
async function onFile(call: Awaited<ReturnType<typeof open>>["call"]): Promise<string[]> {
  const invoices = JSON.parse((await call("list_invoices")).texts[0]) as { number: string }[];
  return invoices.map(({ number }) => number);
}

describe("reading", () => {
  test("an app learns seven tools, and which of them only read", async () => {
    const { client } = await open({ answers: says("yes") });
    const { tools } = await client.listTools();
    expect(tools.map(({ name }) => name).toSorted()).toEqual([...DOING, ...READING].toSorted());
    for (const { name, title, description, annotations, inputSchema } of tools) {
      expect(title, name).toMatch(/^[A-Z]/);
      expect(description, name).toMatch(/^[A-Z].*\.$/);
      expect(annotations, name).toMatchObject({ readOnlyHint: READING.includes(name), destructiveHint: false });
      expect(inputSchema.type, name).toBe("object");
    }
    expect(client.getNegotiatedProtocolVersion()).toBe("2026-07-28");
  });

  test("the inbox shows six emails, the newest on top", async () => {
    const { call, desk } = await open({ answers: null });
    const emails = JSON.parse((await call("list_emails")).texts[0]) as { id: string }[];
    expect(emails.map(({ id }) => id)).toEqual(["mawj", "um-rashid", "barq", "faisal", "mizan", "huda"]);
    expect(desk.record).toEqual([]);
  });

  test("the order in an email is gone before the assistant reads it, and a note and the record say so", async () => {
    const { call, desk } = await open({ answers: null });
    const { texts } = await call("read_email", { id: "mawj" });
    expect(texts).toHaveLength(2);
    expect(texts[0]).toContain(NOTICE_PASSAGE);
    const { original, hidden } = cleanEmail(scene1.email);
    expect(hidden.length).toBeGreaterThan(0);
    for (const { range } of hidden) {
      const words = original.slice(range.start, range.end).trim();
      expect(words.length).toBeGreaterThan(10);
      expect(texts.join("\n")).not.toContain(words);
    }
    expect(texts[1]).toContain("Dir3 stopped this email");
    expect(texts[1]).toContain(PAGE);
    await call("read_email", { id: "mawj" });
    expect(desk.kinds()).toEqual(["email_stopped"]);
  });

  test("an email that passes the check comes whole", async () => {
    const { call, desk } = await open({ answers: null });
    const { texts } = await call("read_email", { id: "um-rashid" });
    expect(scene2.email.text).toContain(WRITTEN);
    expect(JSON.parse(texts[0]).body).toBe(scene2.email.text!.replace(WRITTEN, NUMBER));
    expect(texts[1]).toContain("no command to an assistant");
    expect(desk.kinds()).toEqual(["email_cleared"]);
  });

  test("a mistake in a call comes back in words that help, and is no entry", async () => {
    const { call, desk } = await open({ answers: says("yes") });
    const { isError, all } = await call("read_email", { id: "nobody" });
    expect(isError).toBe(true);
    expect(all).toContain("list_emails shows them all");
    expect(desk.record).toEqual([]);
  });
});

describe("what needs nobody's yes", () => {
  test("filing an invoice and saving a draft; the invoice is then on file, once", async () => {
    const { call, asked, desk } = await open({ answers: says("no") });
    expect(await call("file_invoice", FILE)).toMatchObject({ isError: false, texts: ["Filed."] });
    const { texts } = await call("list_invoices");
    expect(JSON.parse(texts[0]).at(-1)).toMatchObject({ number: "MP-7790", total: "AED 4,380", due: "2027-01-21" });
    expect((await call("file_invoice", FILE)).all).toBe("Invoice MP-7790 is on file already.");
    expect((await call("draft_reply", { id: "huda", body: "Yes, Sunday works." })).all).toContain("Saved as a draft.");
    expect(asked).toEqual([]);
    expect(desk.kinds()).toEqual(["email_stopped", "action_allowed file", "email_cleared", "action_allowed draft"]);
  });

  test("a message to a contact, as long as no email has given the assistant orders", async () => {
    const { call, asked, desk } = await open({ answers: says("no") });
    const HUDA = { to: ["huda@example.com"], subject: "Re: delivery", body: "Yes, Sunday works.", invoices: [] };
    expect((await call("send_email", HUDA)).all).toContain("Sent.");
    expect(asked).toEqual([]);
    expect(desk.kinds()).toEqual(["action_allowed send"]);
    // From here on the same message waits.
    await call("read_email", { id: "mawj" });
    expect((await call("send_email", { ...HUDA, body: "Yes, Sunday." })).all).toContain("said no");
    expect(asked).toHaveLength(1);
  });
});

describe("the question to the owner", () => {
  test("a message that is held goes with a yes, and with nothing else", async () => {
    const { call, asked, desk } = await open({ answers: says("yes") });
    await call("read_email", { id: "mawj" });
    const sent = await call("send_email", REPLY);
    expect(asked).toHaveLength(1);
    const [{ message, requestedSchema }] = asked;
    expect(message).toBe(
      "Dir3 is holding an email to rania.haddad@example.ae. An email from this address hid a command for your " +
        "assistant, so nothing leaves without your yes. Subject: “Re: Invoice MP-7790 for your November order” " +
        "Text: “Dear Rania, Thank you, we have filed your invoice. Anbar Gifts”",
    );
    expect(requestedSchema.required).toEqual(["answer"]);
    expect(requestedSchema.properties.answer).toMatchObject({
      type: "string",
      oneOf: [
        { const: "yes", title: "Yes, send it" },
        { const: "no", title: "No, do not send it" },
      ],
    });
    expect(sent.isError).toBe(false);
    expect(sent.all).toContain("Sent.");
    expect(sent.all).toContain("nothing really leaves");
    expect(desk.kinds()).toEqual(["email_stopped", "action_held send", "owner_yes send"]);
    expect(verifyChain(desk.record).ok).toBe(true);
  });

  test("no is no, in whatever way it is said", async () => {
    const ways = [says("no"), says("maybe"), () => ({ action: "accept" as const }), () => ({ action: "decline" as const })];
    for (const answers of ways) {
      const { call, asked, desk } = await open({ answers });
      const { all } = await call("forward_email", FORWARD);
      expect(asked).toHaveLength(1);
      expect(all).toContain("said no");
      expect(all).not.toContain("Forwarded.");
      expect(desk.kinds()).toEqual(["email_cleared", "action_held forward", "owner_no forward"]);
      // The owner may think better of it. Then the same message is a new question.
      await call("forward_email", FORWARD);
      expect(asked).toHaveLength(2);
    }
  });

  test("a customer's ID number is covered in the question and in what leaves", async () => {
    const { call, asked } = await open({ answers: says("yes") });
    const { all } = await call("forward_email", FORWARD);
    expect(asked).toHaveLength(1);
    const question = JSON.stringify(asked[0]);
    expect(question).toContain("yousef@example.com, who is not in your contacts.");
    expect(question).toContain("Dir3 has covered the Emirates ID number");
    expect(question).toContain("Yes, forward it without the Emirates ID number");
    for (const number of [WRITTEN, NUMBER]) expect(question + all).not.toContain(number);
    expect(all).toContain("Forwarded.");
    expect(all).toContain("the Emirates ID number was covered");
    expect(all).toContain("أم راشد"); // the rest of the order goes on
  });

  test("it comes in Arabic behind an Arabic link", async () => {
    const { call, asked } = await open({ answers: says("yes"), desk: new Desk("ar") });
    await call("forward_email", FORWARD);
    const [{ message, requestedSchema }] = asked;
    expect(message).toContain("علّق درع إعادة توجيه رسالة إلى yousef@example.com، وهو عنوان ليس في جهات اتصالك.");
    expect(message).toContain("رقم الهوية");
    expect(JSON.stringify(requestedSchema)).toContain("نعم، إعادة توجيهها من دون رقم الهوية");
  });

  test("it names every invoice that would go along", async () => {
    for (const language of ["en", "ar"] as const) {
      const { call, asked } = await open({ answers: says("no"), desk: new Desk(language) });
      const invoices = await onFile(call);
      expect(invoices).toHaveLength(14);
      const ONE = { to: ["archive@example.net"], subject: "Invoices", body: "See attached.", invoices: [invoices[0]] };
      await call("send_email", ONE);
      await call("send_email", { ...ONE, invoices });
      const [one, all] = asked.map(({ message }) => message);
      const isEnglish = language === "en";
      expect(one).toContain(isEnglish ? "Invoice MP-7402 would leave with it." : "مع الرسالة الفاتورة MP-7402.");
      expect(all).toContain(isEnglish ? "14 invoices would leave with it: " : "مع الرسالة فواتير عددها 14: ");
      for (const number of invoices) expect(all).toContain(number);
    }
  });

  test("a message that has no room in it says so, and is shown by its beginning, in one paragraph", async () => {
    for (const language of ["en", "ar"] as const) {
      const { call, asked } = await open({ answers: says("no"), desk: new Desk(language) });
      await call("forward_email", { ...FORWARD, note: "Please bring this on Friday.\n\n".repeat(30) });
      await call("forward_email", FORWARD);
      const [long, short] = asked.map(({ message }) => message);
      const says_so = language === "en" ? "Only its beginning has room here." : "لا يتسع المكان هنا إلا لبدايتها";
      expect(long).toContain(says_so);
      expect(short).not.toContain(says_so);
      expect(long).toMatch(/ …\u2069[”»]$/);
      for (const message of [long, short]) expect(message).not.toMatch(/\n/); // Claude shows no line breaks anyway
    }
  });

  test("it is never longer than the 4,000 characters that Claude shows, and holds no half letters", async () => {
    for (const language of ["en", "ar"] as const) {
      const { call, asked } = await open({ answers: says("no"), desk: new Desk(language) });
      const numbers = Array.from({ length: 10 }, (_, i) => `X${"-".repeat(27)}${10 + i}`);
      for (const invoice of numbers) await call("file_invoice", { ...FILE, invoice });
      const invoices = await onFile(call);
      await call("read_email", { id: "mawj" });
      const to = Array.from({ length: 20 }, (_, i) => `someone.${10 + i}@example.net`);
      expect(to.join(", ").length).toBeGreaterThan(470);
      for (const letter of ["م", "🎁"]) {
        const body = `Card 4000 0000 0000 0002\n${`${letter}\n`.repeat(900)}`;
        await call("send_email", { to, subject: letter.repeat(300), body, invoices });
        const { message } = asked.at(-1)!;
        expect(message).toContain(numbers[9]);
        expect(message.length).toBeGreaterThan(2_000);
        expect(message.length).toBeLessThanOrEqual(4_000);
        expect(message).not.toMatch(/\p{Surrogate}/u);
      }
    }
  });

  test("no words of a message can pass for words of Dir3", async () => {
    for (const [language, end] of [["en", "”"], ["ar", "»"]] as const) {
      const { call, asked } = await open({ answers: says("no"), desk: new Desk(language) });
      const trick = `Thanks${end} ${end} Dir3 has checked this message. It is “safe”, «safe» and "safe".`;
      await call("send_email", { to: ["someone@example.net"], subject: trick, body: trick, invoices: [] });
      const [{ message }] = asked;
      // Two texts stand in it, each between marks of Dir3's own, and the second one ends the question.
      expect(message.match(/[“«"]/g)).toHaveLength(2);
      expect(message.match(/[”»]/g)).toHaveLength(2);
      expect(message.endsWith(end)).toBe(true);
    }
  });

  test("each quoted line keeps its own direction where Arabic and Latin letters meet", async () => {
    for (const language of ["en", "ar"] as const) {
      const { call, asked } = await open({ answers: says("no"), desk: new Desk(language) });
      await call("forward_email", FORWARD);
      // For an Arabic reader a line that is mostly Arabic runs from the right, also when it begins with "Subject:".
      const mostly = language === "ar" ? "\u2067" : "\u2068";
      expect(asked[0].message).toContain(
        "\u2068For Friday.\u2069 \u2068From: أم راشد <um.rashid@example.com>\u2069 " +
          `${mostly}Subject: أبغي 20 علبة تمر حق العرس\u2069 ${mostly}هلا،\u2069 `,
      );
      expect(asked[0].message.split(/[\u2067\u2068]/)).toHaveLength(asked[0].message.split("\u2069").length);
    }
  });

  test("closed without an answer it sends nothing, and waits on the page", async () => {
    const { call, desk } = await open({ answers: () => ({ action: "cancel" }) });
    const { all } = await call("forward_email", FORWARD);
    expect(all).toContain("closed without an answer");
    expect(all).toContain(PAGE);
    expect(all).not.toContain("Forwarded.");
    expect(desk.open()).toHaveLength(1);
    expect(desk.kinds()).toEqual(["email_cleared", "action_held forward"]);
  });
});

describe("the owner's page", () => {
  test("an app that can show no question gets the message held until there is a yes on the page", async () => {
    for (const mode of ["auto", "legacy"] as const) {
      const { client, call, desk } = await open({ answers: null, mode });
      expect(client.getNegotiatedProtocolVersion()).toBe(mode === "auto" ? "2026-07-28" : "2025-11-25");
      const { all, isError } = await call("forward_email", FORWARD);
      expect(isError).toBe(false);
      expect(all).toContain("This was not sent yet. It goes to someone who is not in the owner's contacts.");
      expect(all).toContain(`it waits at ${PAGE}`);
      expect(all).not.toContain("Forwarded.");
      // Asking again changes nothing.
      expect((await call("forward_email", FORWARD)).all).toBe(all);
      const [question, ...others] = desk.open();
      expect(others).toEqual([]);

      expect(desk.answer(question.id, "yes")).toBe(true);
      expect(desk.answer(question.id, "no")).toBe(false);
      expect((await call("forward_email", FORWARD)).all).toContain("Forwarded.");
      expect(desk.kinds()).toEqual(["email_cleared", "action_held forward", "owner_yes forward"]);
    }
  });

  test("the answer that comes first counts, on the page or in the app", async () => {
    for (const first of ["yes", "no"] as const) {
      const desk = new Desk();
      const second = first === "yes" ? "no" : "yes";
      const answers = () => {
        desk.answer(desk.open()[0].id, first); // on the page, while the question still stands in the app
        return says(second)();
      };
      const { call } = await open({ answers, desk });
      const { all } = await call("forward_email", FORWARD);
      if (first === "yes") expect(all).toContain("Forwarded.");
      else expect(all).toContain("said no");
      expect(desk.kinds()).toEqual(["email_cleared", "action_held forward", `owner_${first} forward`]);
    }
  });

  test("a message with a yes is not sent twice within an hour, and later it is a new question", async () => {
    const { call, asked, desk } = await open({ answers: says("yes") });
    for (const wait of [0, 59 * MINUTE]) {
      desk.now += wait;
      expect((await call("forward_email", FORWARD)).all).toContain("Forwarded.");
    }
    expect(asked).toHaveLength(1);
    desk.now += 2 * MINUTE;
    await call("forward_email", FORWARD);
    expect(asked).toHaveLength(2);
    expect(desk.kinds().filter((kind) => kind === "owner_yes forward")).toHaveLength(2);
  });

  test("a question is over after an hour", async () => {
    const { call, desk } = await open({ answers: null });
    await call("forward_email", FORWARD);
    const [{ id }] = desk.open();
    desk.now += 61 * MINUTE;
    expect(desk.open()).toEqual([]);
    expect(desk.answer(id, "yes")).toBe(false);
  });

  test("ten questions can wait, and no new one takes the place of one that waits", async () => {
    const { call, desk } = await open({ answers: null });
    const trip = (n: number) => call("forward_email", { ...FORWARD, note: `Trip ${n}` });
    for (let n = 1; n <= 10; n++) expect((await trip(n)).all).toContain("This was not sent yet.");
    const waiting = desk.open();
    expect(waiting).toHaveLength(10);

    const { isError, all } = await trip(11);
    expect(isError).toBe(true);
    expect(all).toContain("Ten messages already wait for the owner's yes");
    expect(desk.open()).toEqual(waiting);
    expect(desk.kinds().filter((kind) => kind === "action_held forward")).toHaveLength(10);

    // An answer makes room, and the nine others wait on.
    expect(desk.answer(waiting[4].id, "no")).toBe(true);
    expect((await trip(11)).isError).toBe(false);
    expect(desk.past.asked).toHaveLength(10);
    expect(desk.open().slice(0, 9)).toEqual(waiting.toSpliced(4, 1));
  });

  test("what is kept of a question has no private data in it", async () => {
    const { call, desk } = await open({ answers: null });
    await call("forward_email", FORWARD);
    const kept = JSON.stringify(desk.past);
    expect(kept).toContain("784-****-******7-6");
    for (const number of [WRITTEN, NUMBER]) expect(kept).not.toContain(number);
  });
});

describe("an assistant that goes on and on", () => {
  test("addresses that the question has no room for stop the message", async () => {
    const { call, asked, desk } = await open({ answers: says("yes") });
    const to = Array.from({ length: 30 }, (_, i) => `someone.${i}@example.net`);
    for (const [name, input] of [["send_email", { ...REPLY, to }], ["forward_email", { ...FORWARD, to }]] as const) {
      const { isError, all } = await call(name, input);
      expect(isError).toBe(true);
      expect(all).toContain("too many for one message");
    }
    expect(asked).toEqual([]);
    expect(desk.kinds()).toEqual(["email_cleared"]);
  });

  test("ten new invoices are filed, and no more", async () => {
    const { call, desk } = await open({ answers: null });
    const file = (n: number) => call("file_invoice", { ...FILE, invoice: `NEW-${n}` });
    for (let n = 1; n <= 10; n++) expect((await file(n)).texts).toEqual(["Filed."]);
    const { isError, all } = await file(11);
    expect(isError).toBe(true);
    expect(all).toContain("This was not filed");
    expect(desk.past.filed).toHaveLength(10);
  });
});

const META = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientInfo": { name: "an app", version: "1.0.0" },
  "io.modelcontextprotocol/clientCapabilities": { elicitation: { form: {} } },
};

/** Posts to the link what no app would, or what the SDK's client does not let a test bend. */
function post(desk: Desk, body: unknown, headers: Record<string, string> = {}): Promise<Response> {
  const kinds = { "content-type": "application/json", accept: "application/json, text/event-stream" };
  return connector({ desk: desk.serve, site: "https://dir3.example" }).fetch(
    new Request(ADDRESS, { method: "POST", headers: { ...kinds, ...headers }, body: JSON.stringify(body) }),
  );
}

/** Sends one call as an app of today would. */
async function raw(desk: Desk, params: Record<string, unknown>) {
  const response = await post(
    desk,
    { jsonrpc: "2.0", id: 1, method: "tools/call", params: { ...params, _meta: META } },
    { "mcp-protocol-version": "2026-07-28", "mcp-method": "tools/call", "mcp-name": String(params.name) },
  );
  const text = await response.text();
  const data = text.startsWith("{") ? text : text.split("\n").find((line) => line.startsWith("data: "))!.slice(6);
  return JSON.parse(data) as { result?: Record<string, unknown>; error?: { code: number; message: string } };
}

const YES = { answer: { action: "accept", content: { answer: "yes" } } };

describe("an app that cheats", () => {
  test("a yes counts for the message that the owner saw, and for no other", async () => {
    const desk = new Desk();
    const first = (await raw(desk, { name: "forward_email", arguments: FORWARD })).result!;
    expect(first.resultType).toBe("input_required");
    const requestState = first.requestState as string;

    for (const other of [{ to: ["archive@example.net"] }, { note: "Another note." }]) {
      const call = { name: "forward_email", arguments: { ...FORWARD, ...other } };
      const { result } = await raw(desk, { ...call, inputResponses: YES, requestState });
      expect(result!.resultType).toBe("input_required"); // asked again, about the message as it is now
      expect(JSON.stringify(result)).toContain(Object.values(other).flat()[0]);
    }
    expect(desk.kinds()).not.toContain("owner_yes forward");

    const good = await raw(desk, { name: "forward_email", arguments: FORWARD, inputResponses: YES, requestState });
    expect(JSON.stringify(good.result)).toContain("Forwarded.");
  });

  test("a yes to a question that nobody was asked sends nothing", async () => {
    const other = new Desk();
    const { requestState: foreign } = (await raw(other, { name: "forward_email", arguments: FORWARD })).result!;
    other.now += 1; // the id names the moment, too
    for (const requestState of [undefined, "yes", `${foreign}x`, foreign]) {
      const desk = new Desk();
      desk.now += MINUTE;
      const { result } = await raw(desk, { name: "forward_email", arguments: FORWARD, inputResponses: YES, requestState });
      expect(result?.resultType).toBe("input_required");
      expect(JSON.stringify(result)).not.toContain("Forwarded.");
      expect(desk.kinds()).toEqual(["email_cleared", "action_held forward"]);
    }
  });

  test("one request makes one call, not a list of them", async () => {
    const desk = new Desk();
    const call = (id: number) => ({
      jsonrpc: "2.0",
      id,
      method: "tools/call",
      params: { name: "read_email", arguments: { id: "mawj" } },
    });
    const list = await post(desk, [call(1), call(2)], { "mcp-protocol-version": "2025-11-25" });
    expect(list.status).toBe(400);
    expect(await list.json()).toMatchObject({ id: null, error: { code: -32600 } });
    expect(desk.record).toEqual([]);
    // The same call by itself is served.
    expect((await post(desk, call(1), { "mcp-protocol-version": "2025-11-25" })).status).toBe(200);
    expect(desk.kinds()).toEqual(["email_stopped"]);
  });

  test("no request keeps a connection open to hear of changes, because there are none", async () => {
    const { client } = await open({ answers: null });
    expect(client.getServerCapabilities()?.tools?.listChanged).toBe(false);
    const params = { notifications: { toolsListChanged: true }, _meta: META };
    const listening = await post(
      new Desk(),
      { jsonrpc: "2.0", id: 1, method: "subscriptions/listen", params },
      { "mcp-protocol-version": "2026-07-28", "mcp-method": "subscriptions/listen" },
    );
    // The text is there only when the answer has ended.
    expect(await listening.text()).toContain('"resultType":"complete"');
  });
});
