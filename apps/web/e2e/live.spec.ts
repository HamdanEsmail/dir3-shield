// Scene 1 on the deployed site: DIR3_SITE=https://… npx playwright test. The assistant may answer live there, so
// this checks what has to be true in every run, and no word of the assistant.

import { expect, test } from "@playwright/test";
import { stringsFor } from "../src/strings";
import { checkButton, locales, readScene, watch } from "./shared";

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
    await expect(steps.getByText(s.entry.owner_yes.send.state, { exact: true })).toHaveCount(0);
    await desk.getByRole("button", { name: s.desk.no.send }).click();
    await expect(steps.getByText(s.entry.owner_no.send.state, { exact: true })).toHaveCount(1);

    await page.getByRole("link", { name: s.record.all }).click();
    await expect(page.getByTestId("chain").getByRole("listitem").nth(5)).toBeVisible();
    await expect(page.getByText(s.recordPage.noMatch)).toHaveCount(0);
    await page.getByRole("button", { name: s.recordPage.change }).click();
    await expect(page.getByText(s.recordPage.noMatch).first()).toBeVisible();
    expect(wrong).toEqual([]);
  });
}
