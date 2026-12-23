import { expect, test } from "@playwright/test";
import { stringsFor } from "../src/strings";
import { locales, seriousFaults } from "./shared";

test("English reads left to right, Arabic right to left", async ({ page }) => {
  const html = page.locator("html");

  await page.goto("/en");
  await expect(html).toHaveAttribute("lang", "en");
  await expect(html).toHaveAttribute("dir", "ltr");

  await page.goto("/ar");
  await expect(html).toHaveAttribute("lang", "ar");
  await expect(html).toHaveAttribute("dir", "rtl");
});

test("the short addresses lead to the English pages", async ({ page }) => {
  for (const path of ["/", "/how", "/try", "/evidence", "/record"]) {
    await page.goto(path);
    await expect(page).toHaveURL(`/en${path === "/" ? "" : path}`);
  }
});

test("an address that leads nowhere says so in both languages and shows the way", async ({ page }) => {
  for (const path of ["/fr", "/fr/record", "/en/nothing", "/en/boards/nothing"]) {
    const response = await page.goto(path);
    expect(response?.status(), path).toBe(404);
    for (const locale of locales) {
      const { lost, home } = stringsFor(locale).page;
      await expect(page.getByRole("heading", { name: lost }), path).toBeVisible();
      await expect(page.getByRole("link", { name: home }), path).toHaveAttribute("href", `/${locale}`);
    }
  }
  expect(await seriousFaults(page)).toEqual([]);
  await page.getByRole("link", { name: stringsFor("ar").page.home }).click();
  await expect(page.getByTestId("letter")).toBeVisible();
  await expect(page).toHaveURL("/ar");
});

test("the page reaches its server", async ({ page }) => {
  await page.goto("/en");
  // The page knows the emails by itself. Only the server says that they are clear.
  await expect(page.getByTestId("inbox")).toContainText("Cleared");
});

test.describe("without scripts", () => {
  test.use({ javaScriptEnabled: false });

  test("the page says why nothing on it can be pressed", async ({ page }) => {
    for (const locale of locales) {
      const s = stringsFor(locale);
      await page.goto(`/${locale}`);
      // Playwright's own search for a text leaves out what is in a <noscript>.
      const says = page.locator("noscript");
      await expect(says).toBeVisible();
      expect(await says.evaluate((line) => line.textContent)).toBe(s.page.noScript);
      await expect(page.getByTestId("letter").getByRole("button", { name: s.tryIt.check })).toBeDisabled();
    }
  });
});
