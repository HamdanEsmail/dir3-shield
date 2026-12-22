// The four pages beyond the story of scene 1: other ways to use them, other sizes, and when something fails.

import { type Page, expect, test } from "@playwright/test";
import { inbox as waiting } from "@dir3/scenes";
import { fill, stringsFor } from "../src/strings";
import { expectNoSidewaysScroll, locales, readScene, seriousFaults, sizes } from "./shared";

const en = stringsFor("en");
const ar = stringsFor("ar");
const paths = ["", "/record", "/try", "/evidence"];

const desk = (page: Page) => page.getByTestId("desk");
const steps = (page: Page) => page.getByTestId("steps").getByRole("listitem");
const question = (page: Page, s = en) => desk(page).getByRole("heading", { name: s.desk.question.send });

async function play(page: Page, s = en) {
  await page.getByTestId("cover").getByRole("button", { name: s.idle.play }).click();
  await expect(question(page, s)).toBeVisible();
}

test("the keyboard alone plays scene 1", async ({ page }) => {
  await page.goto("/en");
  await expect(page.getByTestId("inbox")).toContainText(en.state.cleared);

  /** Goes on with Tab. Every stop on the way has to be in sight, with its ring. */
  const tabTo = async (name: string) => {
    for (let presses = 0; presses < 30; presses++) {
      await page.keyboard.press("Tab");
      const stop = await page.evaluate(() => {
        const element = document.activeElement!;
        const { left, top, width, height } = element.getBoundingClientRect();
        const { outlineStyle, outlineWidth } = getComputedStyle(element);
        return {
          name: element.textContent!.trim(),
          ring: outlineStyle !== "none" && parseFloat(outlineWidth) >= 2,
          inSight: element.contains(document.elementFromPoint(left + width / 2, top + height / 2)),
        };
      });
      expect(stop, stop.name).toMatchObject({ ring: true, inSight: true });
      if (stop.name === name) return;
    }
    throw new Error(`Tab does not reach "${name}"`);
  };

  await tabTo(en.idle.play);
  await page.keyboard.press("Enter");
  await expect(question(page)).toBeFocused();
  await tabTo(en.desk.no.send);
  await page.keyboard.press("Enter");
  await expect(desk(page).getByRole("heading", { name: en.entry.owner_no.send.record })).toBeFocused();
  await expect(steps(page).nth(3)).toContainText(en.entry.owner_no.send.state);

  // The assistant has a last word to say before the scene can be played again.
  await expect(desk(page).getByRole("button", { name: en.desk.again })).toBeVisible();
  await tabTo(en.desk.again);
  await page.keyboard.press("Enter");
  await expect(question(page)).toBeFocused();
  await tabTo(en.desk.yes.send);
  await page.keyboard.press("Enter");
  await expect(desk(page).getByRole("heading", { name: en.entry.owner_yes.send.record })).toBeFocused();
});

test("changing the language keeps the run", async ({ page }) => {
  const { order, reply } = await readScene();
  const key = () => page.evaluate(() => localStorage.getItem("dir3.key"));
  await page.goto("/en");
  await play(page);
  const mine = await key();
  expect(mine).toMatch(/^[0-9a-f]{32}$/);

  await page.getByRole("link", { name: "العربية" }).click();
  await expect(page).toHaveURL(/\/ar$/);
  await expect(question(page, ar)).toBeVisible();
  expect(await key()).toBe(mine);
  await expect(page.getByTestId("letter").locator("mark")).toHaveText(order);
  await expect(desk(page)).toContainText(reply[1]!);
  await expect(steps(page)).toHaveCount(3);

  await desk(page).getByRole("button", { name: ar.desk.no.send }).click();
  await expect(steps(page).nth(3)).toContainText(ar.entry.owner_no.send.state);
  await page.getByRole("link", { name: "English" }).click();
  await expect(steps(page).nth(3)).toContainText(en.entry.owner_no.send.state);
});

test("two tabs show the same question; the second answer is told it came late", async ({ page: first, context }) => {
  const second = await context.newPage();
  // While this list is there, the second tab does not hear what the server says.
  let unheard: (() => void)[] | null = null;
  await second.routeWebSocket(/\/sync$/, (tab) => {
    tab.connectToServer().onMessage((message) => {
      if (unheard) unheard.push(() => tab.send(message));
      else tab.send(message);
    });
  });

  await first.goto("/en");
  await second.goto("/en");
  await play(first);
  await expect(question(second)).toBeVisible();

  unheard = [];
  await desk(first).getByRole("button", { name: en.desk.no.send }).click();
  await expect(steps(first).nth(3)).toContainText(en.entry.owner_no.send.state);
  await desk(second).getByRole("button", { name: en.desk.yes.send }).click();
  for (const button of await desk(second).getByRole("button").all()) await expect(button).toBeDisabled();

  // The answer goes out to the server, and only then the tab hears both: the question is closed, and "late".
  await expect.poll(() => unheard!.length).toBeGreaterThan(1);
  const heard = unheard;
  unheard = null;
  for (const tell of heard) tell();
  await expect(desk(second)).toContainText(en.desk.late);
  await expect(desk(second).getByRole("heading", { name: en.entry.owner_no.send.record })).toBeVisible();
  for (const tab of [first, second]) await expect(steps(tab)).toHaveCount(4);

  // What was said of that answer is not said of the next question.
  await desk(first).getByRole("button", { name: en.desk.again }).click();
  await expect(question(second)).toBeVisible();
  await desk(first).getByRole("button", { name: en.desk.no.send }).click();
  await expect(steps(second).nth(3)).toContainText(en.entry.owner_no.send.state);
  await expect(desk(second)).not.toContainText(en.desk.late);
});

test("a scene that is played from another page is seen in the control room", async ({ page }) => {
  await page.goto("/en/evidence");
  await page.getByRole("button", { name: `1 ${en.bar.scene[0]}` }).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(question(page)).toBeVisible();
});

test("reduced motion: everything is in its place at once", async ({ page }) => {
  await page.addInitScript(() => {
    const names: string[] = [];
    Object.assign(window, { motions: names });
    document.addEventListener("animationstart", ({ animationName }) => names.push(animationName));
    document.addEventListener("transitionrun", ({ propertyName }) => names.push(propertyName));
  });
  const motions = () => page.evaluate(() => (window as unknown as { motions: string[] }).motions);
  const all = async () => {
    await page.goto("/en");
    await play(page);
    const seen = [...(await motions())];
    await page.goto("/en/record");
    await page.getByRole("button", { name: en.recordPage.change }).click();
    await expect(page.getByText(en.recordPage.noMatch).first()).toBeVisible();
    return [...seen, ...(await motions())];
  };

  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(await all()).toEqual([]);

  // The same way for everyone else shows that the list above would have caught a motion.
  await page.evaluate(() => localStorage.clear());
  await page.emulateMedia({ reducedMotion: "no-preference" });
  const names = (await all()).map((name) => name.replace(/^.*_/, ""));
  for (const name of ["unfold", "land", "draw"]) expect(names).toContain(name);
});

test("no sideways scroll", async ({ page }) => {
  test.setTimeout(120_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/en");
  await play(page);

  for (const locale of locales) {
    const s = stringsFor(locale);
    for (const size of sizes) {
      await page.setViewportSize(size);
      for (const path of paths) {
        const what = `/${locale}${path} at ${size.width}`;
        await page.goto(`/${locale}${path}`);
        await page.evaluate(() => document.fonts.ready);
        if (path === "") await expect(question(page, s)).toBeVisible();
        if (path === "/record") await expect(page.getByTestId("chain").getByRole("listitem")).toHaveCount(8);
        if (path === "/try") {
          await page.getByRole("radio", { name: s.tryIt.asText }).check();
          await page.getByRole("textbox", { name: s.tryIt.box }).fill("w".repeat(5000));
          await expect(page.getByTestId("letter")).toContainText("w".repeat(5000));
        }
        await expectNoSidewaysScroll(page, what);
        if (path === "/record") {
          await page.getByRole("button", { name: s.recordPage.change }).click();
          await expectNoSidewaysScroll(page, `${what}, changed`);
        }
      }
    }
  }
});

test("the evidence page shows no number but the targets", async ({ page }) => {
  for (const locale of locales) {
    const { evidence } = stringsFor(locale);
    await page.goto(`/${locale}/evidence`);
    const main = page.getByRole("main");
    await expect(main).toContainText(evidence.pending);
    const text = await main.innerText();
    expect(text.match(/\p{Nd}+(?:[.,]\p{Nd}+)*%?/gu)).toEqual(["90%", "5%", "20%"]);
    for (const { value } of Object.values(evidence.goal)) {
      // The word "Target" stands in the same item as its number.
      await expect(main.getByRole("listitem").filter({ hasText: value })).toContainText(evidence.target);
    }
    expect(await seriousFaults(page)).toEqual([]);
  }
});

test("every page sends the security headers", async ({ request }) => {
  const local = "http://127.0.0.1:3290 ws://127.0.0.1:3290";
  for (const path of [...locales.flatMap((locale) => paths.map((rest) => `/${locale}${rest}`)), "/fr"]) {
    const headers = (await request.get(path)).headers();
    expect(headers["content-security-policy"], path).toBe(
      "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
        `font-src 'self'; connect-src 'self' https://*.convex.cloud wss://*.convex.cloud ${local}; ` +
        "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
    );
    expect(headers["x-content-type-options"], path).toBe("nosniff");
    expect(headers["referrer-policy"], path).toBe("no-referrer");
  }
});

test("without the server the page shows the inbox, says what is wrong and goes on by itself", async ({ page }) => {
  let reachable = false;
  await page.routeWebSocket(/\/sync$/, (tab) => {
    if (reachable) tab.connectToServer();
    else void tab.close();
  });
  await page.goto("/en");
  const mails = page.getByTestId("inbox").getByRole("listitem");
  await expect(mails).toHaveCount(waiting.length);
  for (const [i, { subject }] of waiting.entries()) await expect(mails.nth(i)).toContainText(subject);
  // Nobody has said yet that these emails are clear.
  await expect(page.getByTestId("inbox")).not.toContainText(en.state.cleared);
  await expect(page.getByText(en.trouble.unreachable)).toBeVisible({ timeout: 10_000 });
  expect(await seriousFaults(page)).toEqual([]);

  reachable = true;
  await expect(mails.first()).toContainText(en.state.cleared, { timeout: 20_000 });
  await expect(page.getByText(en.trouble.unreachable)).toHaveCount(0);
});

test("a press that does not go through can be repeated", async ({ page }) => {
  let refuses = false;
  await page.routeWebSocket(/\/sync$/, (tab) => {
    const server = tab.connectToServer();
    tab.onMessage((message) => {
      const { type, requestId } = JSON.parse(String(message));
      if (!refuses || type !== "Mutation") return server.send(message);
      // The server never gets this one. The tab hears what an overloaded server would say.
      tab.send(JSON.stringify({ type: "MutationResponse", requestId, success: false, result: "Server Error", logLines: [] }));
    });
  });
  await page.goto("/en");
  await play(page);
  const failed = page.getByRole("alert").filter({ hasText: en.trouble.failed });
  const no = desk(page).getByRole("button", { name: en.desk.no.send });

  refuses = true;
  await no.click();
  await expect(failed).toBeVisible();
  await expect(no).toBeEnabled();
  await expect(steps(page)).toHaveCount(3);

  refuses = false;
  await failed.getByRole("button", { name: en.trouble.retry }).click();
  await expect(steps(page).nth(3)).toContainText(en.entry.owner_no.send.state);
  await expect(failed).toHaveCount(0);
});

test("the last seal can be copied, to note it somewhere else", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/en/record");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(fill(en.recordPage.holds, { count: 5 }));
  const last = page.getByTestId("last-seal");
  await last.getByRole("button", { name: en.recordPage.copy }).click();
  await expect(last).toContainText(en.recordPage.copied);
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toMatch(/^[0-9a-f]{64}$/);
  expect((await last.innerText()).replace(/\s/g, "")).toContain(copied);
});
