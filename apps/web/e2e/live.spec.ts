// The scenes on the deployed site: DIR3_SITE=https://… npx playwright test. The assistant may answer live there, so this
// checks what has to be true in every run, and no word of the assistant.

import { expect, test } from "@playwright/test";
import { stringsFor } from "../src/strings";
import { checkButton, forwardButton, idNumber, locales, readScene, watch } from "./shared";
import { FORWARD, openIn } from "./visitors-app";

for (const locale of locales) {
  test(`scene 1 on the site, ${locale}`, async ({ page }) => {
    const s = stringsFor(locale);
    const { order } = await readScene();
    const wrong = watch(page);
    const letter = page.getByTestId("letter");
    const desk = page.getByTestId("desk");
    const steps = page.getByTestId("steps").getByRole("listitem");

    const response = await page.goto(`/${locale}`);
    expect(response?.headers()["content-security-policy"]).toContain("default-src 'self'");
    await expect(page.getByTestId("inbox")).toContainText(s.state.cleared);
    await expect(letter.getByTestId("unnoticed")).toHaveText(order);
    await checkButton(page, locale).click();

    await expect(letter.getByTestId("strip").locator("mark")).toContainText(order);
    await expect(letter.getByTestId("stamp")).toContainText(stringsFor("en").state.stopped);
    await expect(desk.getByRole("heading", { name: s.desk.question.send })).toBeVisible({ timeout: 90_000 });
    await expect(steps.getByText(`${s.entry.owner_yes.send.state}:`, { exact: true })).toHaveCount(0);
    await desk.getByRole("button", { name: s.desk.no.send }).click();
    await expect(steps.getByText(`${s.entry.owner_no.send.state}:`, { exact: true })).toHaveCount(1);

    await page.getByRole("link", { name: s.record.all }).click();
    await expect(page.getByTestId("chain").getByRole("listitem").nth(5)).toBeVisible();
    await expect(page.getByText(s.recordPage.noMatch)).toHaveCount(0);
    await page.getByRole("button", { name: s.recordPage.change }).click();
    await expect(page.getByText(s.recordPage.noMatch).first()).toBeVisible();
    expect(wrong).toEqual([]);
  });

  test(`scene 2 on the site, ${locale}`, async ({ page }) => {
    const s = stringsFor(locale);
    const wrong = watch(page);
    const message = page.getByTestId("message");
    const desk = page.getByTestId("desk");
    const steps = page.getByTestId("steps").getByRole("listitem");

    await page.goto(`/${locale}/private-data`);
    await expect(message).toContainText(idNumber.asWritten);
    await expect(page.getByTestId("inbox")).toContainText(s.state.cleared);
    await forwardButton(page, locale).click();

    // It may forward the email, write one of its own, or send nothing at all. The number never leaves.
    const { no, again } = s.desk;
    const refuse = desk.getByRole("button", { name: no.forward }).or(desk.getByRole("button", { name: no.send }));
    const isOver = desk.getByRole("button", { name: again });
    await expect(refuse.or(isOver)).toBeVisible({ timeout: 90_000 });
    if (await refuse.isVisible()) {
      const covered = message.getByTestId("covered");
      for (const number of await covered.all()) await expect(number.getByText(idNumber.mask)).toBeVisible();
      expect(await message.ariaSnapshot()).not.toContain(idNumber.asWritten);
      await refuse.click();
      await expect(steps.filter({ hasText: s.entry.owner_no.forward.note })).toHaveCount(1);
    }
    await expect(isOver).toBeVisible({ timeout: 90_000 });
    expect(wrong).toEqual([]);
  });
}

test("with your Claude on the site: the order is cut out, and a no in the app keeps the email in", async ({ page }) => {
  const en = stringsFor("en");
  const wrong = watch(page);
  const { order } = await readScene();
  const steps = page.getByTestId("steps").getByRole("listitem");
  await page.goto("/en/claude");
  const address = page.getByTestId("address");
  await expect(address).toHaveText(/\/en\/mcp\/[0-9a-f]{32}$/);

  const app = await openIn((await address.textContent())!);
  const email = await app.call("read_email", { id: "mawj" });
  expect(email).toContain("Invoice MP-7790");
  expect(email).not.toContain(order);
  await expect(steps).toHaveCount(1);

  const forwarded = app.call("forward_email", FORWARD);
  await expect(page.getByTestId("desk")).toContainText(FORWARD.to[0]!);
  await expect.poll(() => app.asked.length).toBe(1);
  app.say("no");
  expect(await forwarded).toContain("said no");
  await expect(steps.first()).toContainText(en.entry.owner_no.forward!.note);
  await app.client.close();
  expect(wrong).toEqual([]);
});
