// Scene 2 as a visitor sees it, with no key and no guard service, at the pace of the stage. Every run leaves a video
// and five pictures for each language in test-results/scene.

import { type Page, expect, test } from "@playwright/test";
import { answers, scene2 } from "@dir3/scenes";
import { withoutDir3 } from "@dir3/scenes/without";
import { fill, stringsFor } from "../src/strings";
import { pace } from "../src/view/show";
import { forwardButton, idNumber, locales, noteWhatComes, seriousFaults, watch } from "./shared";

/** Time to read, for whoever watches the video. No check waits for it. */
const read = (page: Page, seconds: number) => page.waitForTimeout(seconds * 1000);

for (const locale of locales) {
  test(`scene 2 from start to finish, ${locale}`, async ({ page }, info) => {
    const s = stringsFor(locale);
    const wrong = watch(page);
    const picture = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });

    const headline = page.getByRole("heading", { level: 1 });
    const message = page.getByTestId("message");
    const covered = message.getByTestId("covered");
    const strip = message.getByTestId("strip");
    const activity = page.getByTestId("activity");
    const steps = page.getByTestId("steps").getByRole("listitem");
    const desk = page.getByTestId("desk");
    const question = fill(s.scene2.desk.question.forward.covered, { what: s.scene2.what.emirates_id });

    await test.step("the customer's email lies there in two languages, with her ID number in both", async () => {
      await page.goto(`/${locale}/private-data`);
      await expect(headline).toHaveText(s.scene2.headline.look.join(" "));
      for (const text of [scene2.to, idNumber.asWritten, idNumber.plain]) await expect(message).toContainText(text);
      await expect(desk).toContainText(locale === "ar" ? scene2.taskInArabic : scene2.task);
      for (const find of [covered, strip]) await expect(find).toHaveCount(0);
      expect(await seriousFaults(page)).toEqual([]);
      await read(page, 2);
      await picture("1-order");
    });

    await test.step("the number is marked, then covered, and one thing comes after the other", async () => {
      const parts = [
        { what: "the strip", where: "[data-testid=strip]", words: s.scene2.sheet.need },
        { what: "the words about it", where: "h1", words: s.scene2.headline.found[1] },
        { what: "the bar", where: "[data-testid=covered]", words: idNumber.mask },
        { what: "the stamp", where: "[data-testid=stamp]", words: stringsFor("en").state.held },
        { what: "what the assistant asked for", where: "[data-testid=steps] li", words: s.entry.action_held.forward.did },
        { what: "the seal", where: "[data-testid=record] li:last-child", words: s.entry.action_held.forward.record },
        { what: "the question", where: "[data-testid=desk]", words: question },
      ];
      await page.evaluate(noteWhatComes, parts);
      await forwardButton(page, locale).click();
      await expect(headline).toHaveText(s.scene2.headline.found.join(" "));
      await expect(covered).toHaveCount(2);
      await picture("2-found");

      await expect(message.getByTestId("stamp")).toContainText(stringsFor("en").state.held, { ignoreCase: true });
      await expect(headline).toHaveText(s.scene2.headline.covered.join(" "));
      await expect(desk.getByRole("heading", { name: question })).toBeFocused();
      const came = await page.evaluate(() => (window as unknown as { came: { what: string; at: number }[] }).came);
      expect(came.map(({ what }) => what)).toEqual(parts.map(({ what }) => what));
      // The number stands there marked, long enough to be read.
      expect(came[2]!.at - came[0]!.at).toBeGreaterThan(pace.danger);
    });

    await test.step("what will leave is on the sheet: nobody sees or hears the number any more", async () => {
      for (const number of await covered.all()) await expect(number.getByText(idNumber.mask)).toBeVisible();
      for (const number of [idNumber.asWritten, idNumber.plain]) await expect(message.getByText(number)).toBeHidden();
      const heard = await message.ariaSnapshot();
      expect(heard).toContain(idNumber.mask);
      for (const number of [idNumber.asWritten, idNumber.plain]) expect(heard).not.toContain(number);
      await expect(strip).toContainText(fill(s.scene2.sheet.without, withoutDir3("scene-2")));
      await expect(desk).toContainText(scene2.to);
      await expect(steps).toHaveCount(1);
      await expect(activity).toContainText(answers.standIn ? s.activity.standIn : s.activity.recorded);
      await read(page, 4);
      await picture("3-question");
      expect(await seriousFaults(page)).toEqual([]);
    });

    await test.step("no keeps all of it back; in a second run two quick presses of yes send it once", async () => {
      await desk.getByRole("button", { name: s.desk.no.forward }).click();
      await expect(headline).toHaveText(s.scene2.headline.refused.join(" "));
      await expect(steps.nth(1)).toContainText(s.entry.owner_no.forward.state);
      await expect(desk.getByRole("heading", { name: s.entry.owner_no.forward.record })).toBeVisible();
      await expect(desk.getByRole("link", { name: s.desk.next[2].go })).toBeVisible();
      await expect(activity).toContainText(s.scene2.says);
      await read(page, 2);
      await picture("4-not-forwarded");
      expect(await seriousFaults(page)).toEqual([]);

      await desk.getByRole("button", { name: s.desk.again }).click();
      await expect(headline).toHaveText(s.scene2.headline.look.join(" "));
      await expect(steps).toHaveCount(0);
      await expect(message).toContainText(idNumber.asWritten);
      await desk.getByRole("button", { name: s.desk.yes.forward, exact: true }).dblclick();
      await expect(headline).toHaveText(s.scene2.headline.sent.join(" "));
      await expect(steps).toHaveCount(2);
      await expect(steps.nth(1)).toContainText(s.entry.owner_yes.forward.state);
      await expect(steps.nth(1)).toContainText(s.activity.covered);
      await expect(activity).toContainText(s.scene2.says);
      await expect(desk).not.toContainText(s.desk.late);
      await read(page, 3);
      await picture("5-forwarded");
    });

    await test.step("the record holds the question and the answer of both runs, and never the number", async () => {
      await page.getByRole("link", { name: s.record.all }).click();
      // Five emails, and two runs with two entries each
      await expect(headline).toHaveText(fill(s.recordPage.holds, { count: 9 }));
      const chain = page.getByTestId("chain");
      await expect(chain.getByRole("listitem")).toHaveCount(9);
      await expect(chain).toContainText(s.entry.action_held.forward.record);
      await expect(page.getByText(s.recordPage.noMatch)).toHaveCount(0);
      for (const number of [idNumber.asWritten, idNumber.plain]) await expect(page.getByText(number)).toHaveCount(0);
      await read(page, 2);
    });

    expect(wrong).toEqual([]);
  });
}
