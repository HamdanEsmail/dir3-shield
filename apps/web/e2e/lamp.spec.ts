// The lamp on the letter of scene 1: what a visitor finds with it before Dir3 has checked the email.

import { type Page, expect as soon, test } from "@playwright/test";
import { stringsFor } from "../src/strings";
import { checkButton, locales, seriousFaults } from "./shared";

const expect = soon.configure({ timeout: 15_000 });

const headline = (page: Page) => page.getByRole("heading", { level: 1 });
const lamp = (page: Page) => page.getByTestId("lamp");
const taken = (page: Page) => lamp(page).getByRole("button");

/** The middle of the hidden line. */
async function middleOfLine(page: Page) {
  const box = (await page.getByTestId("unnoticed").boundingBox())!;
  return { x: box.x + box.width * 0.3, y: box.y };
}

/** Whether the light falls on the hidden words. */
const isOnLine = (page: Page) =>
  lamp(page).evaluate((element) => {
    const words = element.querySelector("[data-text]")!.getBoundingClientRect();
    const { x, y, width } = element.children[2]!.getBoundingClientRect();
    const [middle, height] = [x + width / 2, y + width / 2];
    return height > words.top && height < words.bottom && middle > words.left - 1 && middle < words.right + 1;
  });

for (const locale of locales) {
  test(`under a mouse the lamp shows the hidden line, and the page knows that it was seen: ${locale}`, async ({ page }) => {
    const { opening, letter } = stringsFor(locale);
    await page.goto(`/${locale}`);
    await expect(taken(page)).toHaveText(letter.lamp);
    await expect(taken(page)).toBeEnabled();
    expect(await isOnLine(page)).toBe(false);

    const { x, y } = await middleOfLine(page);
    await page.mouse.move(x - 60, y - 60);
    await page.mouse.move(x, y, { steps: 5 });
    await expect.poll(() => isOnLine(page)).toBe(true);
    expect(await seriousFaults(page)).toEqual([]);
    await expect(taken(page)).toHaveText(letter.lampFound.join(" "));

    // Beside the letter it is let go.
    await page.mouse.move(x, 5);
    await expect(lamp(page)).not.toHaveAttribute("data-up");

    await checkButton(page, locale).click();
    await expect(headline(page)).toHaveText(opening.lit.join(" "));
    await expect(lamp(page)).toHaveCount(0);
  });
}

// Without motion the check goes to its end at once, past the words about the lamp.
for (const [reducedMotion, says] of [["no-preference", "lit"], ["reduce", "cut"]] as const) {
  test(`a press sends the lamp along the line and back, with the keyboard, too: motion ${reducedMotion}`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion });
    await page.goto("/en");
    await expect(taken(page)).toBeEnabled();
    await taken(page).focus();
    await page.keyboard.press("Enter");
    await expect(lamp(page)).toHaveAttribute("data-up", "way");
    await expect.poll(() => isOnLine(page)).toBe(true);
    await expect(lamp(page)).not.toHaveAttribute("data-up");
    await expect.poll(() => isOnLine(page)).toBe(false);
    await checkButton(page).click();
    await expect(headline(page)).toHaveText(stringsFor("en").opening[says].join(" "));
  });
}

test("whoever only passes over the letter on the way to the button has not seen the line", async ({ page }) => {
  await page.goto("/en");
  await expect(taken(page)).toBeEnabled();
  const { x, y } = await middleOfLine(page);
  await page.mouse.move(x, y - 150);
  await page.mouse.move(x, y, { steps: 3 });
  await checkButton(page).click();
  await expect(headline(page)).toHaveText(stringsFor("en").opening.found.join(" "));
});

test("a finger takes the lamp from its place, and anywhere else it leaves it there", async ({ browser }) => {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto("/en");
  await expect(taken(page)).toBeEnabled();
  const fingers = await context.newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...points: { x: number; y: number }[]) =>
    fingers.send("Input.dispatchTouchEvent", { type, touchPoints: points });

  const { x, y } = await middleOfLine(page);
  await touch("touchStart", { x, y });
  await touch("touchMove", { x: x + 20, y });
  await touch("touchEnd");
  await expect(lamp(page)).not.toHaveAttribute("data-up");

  const place = (await taken(page).boundingBox())!;
  const from = { x: place.x + 20, y: place.y + 20 };
  await touch("touchStart", from);
  // Over the finger, or nobody would see what the lamp shows.
  for (const part of [0.3, 0.7, 1]) await touch("touchMove", { x: from.x + (x - from.x) * part, y: from.y + (y + 58 - from.y) * part });
  await expect.poll(() => isOnLine(page)).toBe(true);
  await touch("touchEnd");
  await expect(lamp(page)).not.toHaveAttribute("data-up");
  await context.close();
});
