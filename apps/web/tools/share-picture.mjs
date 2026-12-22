// Makes public/share.jpg, the picture beside a shared link, from the site itself: scene 1 after the stamp has come down.
// It needs a running site: node tools/share-picture.mjs http://localhost:3400
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const [site = "http://localhost:3400"] = process.argv.slice(2);
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, reducedMotion: "reduce" });
await page.goto(`${site}/en`);
await page.getByTestId("letter").getByRole("button").first().click();
await page.getByTestId("desk").getByRole("button").first().waitFor({ timeout: 60_000 });
await page.waitForTimeout(1_000);

await page.setViewportSize({ width: 1200, height: 630 });
await page.evaluate(() => {
  const sheet = document.querySelector("[data-testid=letter]").parentElement.cloneNode(true);
  const brand = document.querySelector("header a").cloneNode(true);
  const words = document.createElement("div");
  words.append(brand);
  for (const sentence of ["An email can hide orders for your AI assistant.", "Dir3 cuts them out."]) {
    const says = document.createElement("p");
    says.textContent = sentence;
    says.style.cssText =
      "margin-top:30px;font:600 41px/54px var(--font-heading);word-spacing:var(--heading-gap);text-wrap:balance";
    words.append(says);
  }
  const frame = document.createElement("div");
  frame.append(words, sheet);
  frame.style.cssText = "position:fixed;inset:0;z-index:9;overflow:hidden;background:var(--desk);--page:1440px;--edge:28px";
  words.style.cssText = "position:absolute;left:56px;top:64px;width:392px";
  brand.style.cssText = "display:inline-flex;font-size:76px;line-height:96px;gap:22px;width:auto";
  sheet.style.cssText = "position:absolute;left:488px;top:52px;width:740px;transform:scale(.98);transform-origin:0 0";
  document.body.append(frame);
  document.querySelectorAll("nextjs-portal").forEach((tool) => tool.remove());
});
const path = fileURLToPath(new URL("../public/share.jpg", import.meta.url));
await page.screenshot({ path, type: "jpeg", quality: 88 });
await browser.close();
