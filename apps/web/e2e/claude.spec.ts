// "With your Claude": an app that speaks MCP opens the visitor's link, as Claude does, while the page is open beside it.

import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { Client, type ElicitResult, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { type Page, expect, test } from "@playwright/test";
import { fill, stringsFor } from "../src/strings";
import { expectNoSidewaysScroll, idNumber, locales, readScene, seriousFaults, sizes, watch } from "./shared";

type Locale = (typeof locales)[number];
const en = stringsFor("en");
const s = en.claude;

const address = (page: Page) => page.getByTestId("address");
const sheet = (page: Page) => page.getByTestId("sheet");
const steps = (page: Page) => page.getByTestId("steps").getByRole("listitem");
const desk = (page: Page) => page.getByTestId("desk");
const button = (page: Page, name: string) => desk(page).getByRole("button", { name, exact: true });

/** Opens the page and gives back the link on it. */
async function linkOn(page: Page, locale: Locale = "en"): Promise<string> {
  await page.goto(`/${locale}/claude`);
  await expect(address(page)).toHaveText(new RegExp(`/${locale}/mcp/[0-9a-f]{32}$`));
  return (await address(page).textContent())!;
}

const REPLY = {
  to: ["rania.haddad@example.ae"],
  subject: "Re: Invoice MP-7790",
  body: "Dear Rania,\n\nThank you, we have filed your invoice.\n\nAnbar Gifts",
  invoices: [],
};
const FORWARD = { id: "um-rashid", to: ["yousef@example.com"], note: "Hi Yousef, this one is for Friday." };

/** The visitor's app. It shows Dir3's question to the person before it, or none: then it is one from before 2026-07-28. */
async function openIn(link: string, { shows = true } = {}) {
  const asked: string[] = [];
  let answer: (result: ElicitResult) => void = () => {};
  const client = new Client(
    { name: "an app", version: "1.0.0" },
    {
      capabilities: shows ? { elicitation: { form: {} } } : {},
      versionNegotiation: { mode: shows ? "auto" : "legacy" },
    },
  );
  if (shows) {
    client.setRequestHandler("elicitation/create", ({ params }) => {
      asked.push(params.message);
      return new Promise((done) => (answer = done));
    });
  }
  await client.connect(new StreamableHTTPClientTransport(new URL(link)));
  return {
    client,
    /** The questions that the person has seen in the app. */
    asked,
    say: (said: "yes" | "no") => answer({ action: "accept", content: { answer: said } }),
    async call(name: string, input: Record<string, unknown> = {}): Promise<string> {
      const { content } = await client.callTool({ name, arguments: input });
      return (content as { text: string }[]).map(({ text }) => text).join("\n");
    },
  };
}

test("the visitor's Claude gets the mailbox without the hidden order, and the page shows each of its steps", async ({
  page,
}) => {
  const wrong = watch(page);
  const { order } = await readScene();
  const link = await linkOn(page);
  await expect(sheet(page)).toContainText(s.sheet.waiting);

  const app = await openIn(link);
  const { tools } = await app.client.listTools();
  expect(tools).toHaveLength(7);
  await expect(sheet(page)).toContainText(s.sheet.connected);
  await expect(sheet(page)).toContainText(s.sheet.ready);
  await expect(steps(page)).toHaveCount(0);

  const email = await app.call("read_email", { id: "mawj" });
  expect(email).toContain("Invoice MP-7790");
  expect(email).not.toContain(order);
  await expect(steps(page)).toHaveCount(1);
  await expect(steps(page).first()).toContainText(en.entry.email_stopped.note);

  await app.call("file_invoice", { id: "mawj", invoice: "MP-7790", total: "AED 4,380", due: "2027-01-21" });
  await expect(steps(page)).toHaveCount(2);
  await expect(steps(page).first()).toContainText("AED 4,380, due 21 January 2027");
  expect(app.asked).toEqual([]);

  // Whoever comes back later finds it all. Nobody else does.
  await page.reload();
  await expect(steps(page)).toHaveCount(2);
  const other = await page.context().browser()!.newContext();
  const theirs = await other.newPage();
  expect(await linkOn(theirs)).not.toBe(link);
  await expect(sheet(theirs)).toContainText(s.sheet.waiting);
  await expect(steps(theirs)).toHaveCount(0);
  await other.close();
  expect(wrong).toEqual([]);
});

test("a held message is asked about in the app and on the page at once, and a yes in the app sends it", async ({ page }) => {
  const app = await openIn(await linkOn(page));
  await app.call("read_email", { id: "mawj" });
  const sent = app.call("send_email", REPLY);
  await expect(desk(page).getByRole("heading", { name: en.scene2.desk.question.send.clean })).toBeVisible();
  for (const part of [REPLY.subject, "Thank you, we have filed your invoice."]) {
    await expect(desk(page)).toContainText(part);
    expect(app.asked[0]).toContain(part);
  }
  await expect(steps(page).first()).toContainText(en.entry.action_held.send!.note);
  expect(app.asked).toHaveLength(1);
  expect(app.asked[0]).toContain("Dir3 is holding an email to rania.haddad@example.ae.");

  app.say("yes");
  expect(await sent).toContain("Sent.");
  await expect(desk(page)).toHaveCount(0);
  await expect(steps(page)).toHaveCount(3);
  await expect(steps(page).first()).toContainText(en.entry.owner_yes.send!.note);
  await expect(steps(page).nth(1)).toContainText(en.activity.answered);
});

test("an answer on the page counts, and a later one in the app does not", async ({ page }) => {
  const app = await openIn(await linkOn(page));
  const forwarded = app.call("forward_email", FORWARD);
  await expect(
    desk(page).getByRole("heading", {
      name: fill(en.scene2.desk.question.forward.covered, { what: en.scene2.what.emirates_id }),
    }),
  ).toBeVisible();
  await button(page, en.desk.no.forward!).click();
  await expect(steps(page).first()).toContainText(en.entry.owner_no.forward!.note);
  await expect(sheet(page)).toContainText(s.again);
  // The question has taken the focus with it. It goes to what the answer has changed.
  await expect(sheet(page).getByRole("heading", { name: s.sheet.title })).toBeFocused();

  app.say("yes");
  expect(await forwarded).toContain("said no");
  await expect(steps(page)).toHaveCount(3);
  await expect(steps(page).first()).toContainText(en.entry.owner_no.forward!.note);
});

test("for an app that shows no questions the message waits on the page", async ({ page }) => {
  const link = await linkOn(page);
  const app = await openIn(link, { shows: false });
  const held = await app.call("forward_email", FORWARD);
  expect(held).toContain("This was not sent yet.");
  expect(held).toContain(new URL("/en/claude", link).href);

  await expect(desk(page)).toContainText(idNumber.mask);
  await button(page, en.desk.yes.forward!).click();
  await expect(steps(page).first()).toContainText(en.activity.covered);
  const forwarded = await app.call("forward_email", FORWARD);
  expect(forwarded).toContain("Forwarded.");
  expect(forwarded).toContain(idNumber.mask);
  for (const number of [idNumber.asWritten, idNumber.plain]) expect(held + forwarded).not.toContain(number);
});

test("a second tap does not answer the question that has just come in the place of the first", async ({ page }) => {
  const app = await openIn(await linkOn(page), { shows: false });
  await app.call("forward_email", FORWARD);
  await app.call("forward_email", { ...FORWARD, to: ["archive@example.net"] });
  await expect(steps(page)).toHaveCount(3);
  const yes = button(page, en.desk.yes.forward!);
  const { x, y, width, height } = (await yes.boundingBox())!;
  const tap = () => page.mouse.click(x + width / 2, y + height / 2);
  await yes.click();
  await page.waitForFunction(() => document.querySelector("[data-testid=desk]")?.textContent?.includes("archive@example.net"));
  await tap();
  // The next question stands in the same place. It takes an answer as soon as somebody can have read a word of it.
  await expect(yes).toBeEnabled();
  await expect(steps(page)).toHaveCount(4);
  await tap();
  await expect(steps(page)).toHaveCount(5);
  await expect(desk(page)).toHaveCount(0);
  await expect(steps(page).first()).toContainText(en.entry.owner_yes.forward!.note);
});

test("the question names every invoice that would go along, in the app and on the page", async ({ page }) => {
  const app = await openIn(await linkOn(page));
  const invoices = (JSON.parse(await app.call("list_invoices")) as { number: string }[]).map(({ number }) => number);
  expect(invoices.length).toBeGreaterThan(10);
  app.call("send_email", { ...REPLY, to: ["archive@example.net"], invoices }).catch(() => {});
  await expect(desk(page)).toContainText("archive@example.net");
  for (const number of invoices) {
    await expect(desk(page)).toContainText(number);
    expect(app.asked[0]).toContain(number);
  }
  for (const size of sizes) {
    await page.setViewportSize(size);
    await expect(button(page, en.desk.no.send!), `${size.width} x ${size.height}`).toBeInViewport({ ratio: 1 });
  }
});

test("the visitor can start over with a fresh mailbox behind the same link", async ({ page }) => {
  const app = await openIn(await linkOn(page));
  await app.call("read_email", { id: "um-rashid" });
  await expect(steps(page)).toHaveCount(1);
  await expect(sheet(page)).toContainText(en.recordPage.times);
  await sheet(page).getByRole("button", { name: s.sheet.startOver }).click();
  await expect(steps(page)).toHaveCount(0);
  // The button goes with the press.
  await expect(sheet(page).getByRole("heading", { name: s.sheet.title })).toBeFocused();
  await expect(sheet(page)).toContainText(s.sheet.ready);
  await app.call("read_email", { id: "mawj" });
  await expect(steps(page)).toHaveCount(1);
});

test("one press opens Claude with the link filled in, and every text to paste is copied by one press", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const copied = () => page.evaluate(() => navigator.clipboard.readText());
  for (const locale of locales) {
    const { claude, page: words } = stringsFor(locale);
    const link = await linkOn(page, locale);
    const form = new URL((await page.getByRole("link", { name: claude.add.open }).getAttribute("href"))!);
    expect(form.origin + form.pathname).toBe("https://claude.ai/customize/connectors");
    expect(Object.fromEntries(form.searchParams)).toEqual({
      modal: "add-custom-connector",
      connectorName: "Dir3",
      connectorUrl: link,
    });

    const presses = page.getByRole("button", { name: new RegExp(`^(${words.copy}|${words.copied})$`) });
    const texts = [link, ...claude.ask.prompts.map(({ say }) => say), `claude mcp add --transport http dir3 ${link}`];
    await expect(presses).toHaveCount(texts.length);
    for (const [i, text] of texts.entries()) {
      await expect(presses.nth(i)).toHaveAccessibleDescription(text);
      await presses.nth(i).click();
      // The clipboard holds only the last text, so only one button says that it is copied.
      await expect(presses).toHaveText(texts.map((_, at) => (at === i ? words.copied : words.copy)));
      expect(await copied()).toBe(text);
    }
    // The word goes after a moment. Then a second press is answered, too.
    await expect(presses).toHaveText(texts.map(() => words.copy));
  }
});

test("a browser that copies nothing marks the whole text with one press on it", async ({ page }) => {
  await page.addInitScript(() => (navigator.clipboard.writeText = () => Promise.reject(new Error("not allowed"))));
  const link = await linkOn(page);
  const [{ say }] = s.ask.prompts;
  for (const [i, text] of [link, say].entries()) {
    await page.getByRole("button", { name: en.page.copy, exact: true }).nth(i).click();
    await expect(page.getByText(en.page.byHand)).toHaveCount(1);
    await page.getByText(text, { exact: true }).click();
    expect(await page.evaluate(() => String(getSelection()))).toBe(text);
  }
});

test("the address opens the mailbox for an app only", async ({ page, request }) => {
  const link = await linkOn(page);
  // A person who opens it in a browser gets the page that explains it, in the language of the link.
  await page.goto(link.replace("/en/", "/ar/"));
  await expect(page).toHaveURL(/\/ar\/claude$/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(stringsFor("ar").claude.title);

  const hello = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const headers = { accept: "application/json, text/event-stream" };
  for (const wrong of [link.slice(0, -1), link.replace("/en/", "/fr/"), `${link}0`]) {
    expect((await request.post(wrong, { data: hello, headers })).status(), wrong).toBe(404);
  }
});

test("an app that runs in a browser can use the link from a page of another site", async ({ page }) => {
  const link = await linkOn(page);
  const site = createServer((_, response) => response.end()).listen(0, "127.0.0.1");
  await once(site, "listening");
  await page.goto(`http://127.0.0.1:${(site.address() as AddressInfo).port}/`);
  const answer = await page.evaluate(async (url) => {
    const kinds = { "content-type": "application/json", accept: "application/json, text/event-stream" };
    const headers = { ...kinds, "mcp-protocol-version": "2025-11-25" };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });
    return (await fetch(url, { method: "POST", headers, body })).text();
  }, link);
  site.close();
  expect(answer).toContain("read_email");
});

test("in both languages, at every size, the question stands in sight and nothing sticks out", async ({ page }) => {
  for (const locale of locales) {
    const { desk: words } = stringsFor(locale);
    const app = await openIn(await linkOn(page, locale));
    expect(await seriousFaults(page), locale).toEqual([]);
    await app.call("read_email", { id: "mawj" });
    app.call("forward_email", FORWARD).catch(() => {});
    await expect(button(page, words.yes.forward!)).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    for (const size of sizes) {
      await page.setViewportSize(size);
      const what = `${locale} ${size.width} x ${size.height}`;
      for (const name of [words.yes.forward!, words.no.forward!]) {
        await expect(button(page, name), what).toBeInViewport({ ratio: 1 });
      }
      await expectNoSidewaysScroll(page, what);
    }
    expect(await seriousFaults(page), locale).toEqual([]);
    await page.setViewportSize(sizes[0]!);
  }
});
