import { expect, test } from "@playwright/test";

test("English reads left to right, Arabic right to left", async ({ page }) => {
  const html = page.locator("html");

  await page.goto("/en");
  await expect(html).toHaveAttribute("lang", "en");
  await expect(html).toHaveAttribute("dir", "ltr");

  await page.goto("/ar");
  await expect(html).toHaveAttribute("lang", "ar");
  await expect(html).toHaveAttribute("dir", "rtl");

  await page.goto("/");
  await expect(page).toHaveURL("/en");
});

test("an unknown language is a 404", async ({ page }) => {
  const response = await page.goto("/fr");
  expect(response?.status()).toBe(404);
});

test("the page reaches its server", async ({ page }) => {
  await page.goto("/en");
  // The page knows the emails by itself. Only the server says that they are clear.
  await expect(page.getByTestId("inbox")).toContainText("Cleared");
});
