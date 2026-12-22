// Scene 1 as a visitor sees it, with no key and no guard service, at the pace of the stage. Every run leaves
// a video and six pictures for each language in test-results/scene.

import { type Page, expect, test } from "@playwright/test";
import { inbox as waiting, scene1 } from "@dir3/scenes";
import { fill, listed, stringsFor } from "../src/strings";
import { locales, readScene, seriousFaults, watch } from "./shared";

/** Time to read, for whoever watches the video. No check waits for it. */
const read = (page: Page, seconds: number) => page.waitForTimeout(seconds * 1000);

for (const locale of locales) {
  test(`scene 1 from start to finish, ${locale}`, async ({ page }, info) => {
    const s = stringsFor(locale);
    const scene = await readScene();
    const wrong = watch(page);
    const picture = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });

    const mails = page.getByTestId("inbox").getByRole("listitem");
    const letter = page.getByTestId("letter");
    const steps = page.getByTestId("steps").getByRole("listitem");
    const desk = page.getByTestId("desk");
    const sent = steps.getByText(s.entry.owner_yes.send.state, { exact: true });

    await test.step("five emails are cleared; the new one is checked, then stopped", async () => {
      await page.goto(`/${locale}`);
      await expect(mails).toHaveCount(waiting.length);
      for (const mail of await mails.all()) await expect(mail).toContainText(s.state.cleared);
      expect(waiting).toHaveLength(5);
      await read(page, 2);
      await picture("1-inbox");

      await page.getByRole("button", { name: `1 ${s.bar.scene[0]}` }).click();
      await expect(mails).toHaveCount(6);
      await expect(mails.first()).toContainText(scene1.email.subject);
      await expect(mails.first()).toContainText(s.state.checking);
      await expect(letter).toContainText(s.letter.checking);
      await expect(mails.first()).toContainText(s.state.stopped);
      await expect(letter.getByTestId("stamp")).toContainText(stringsFor("en").state.stopped, { ignoreCase: true });
    });

    await test.step("the letter shows the hidden line in its place, how it was hidden and what it means", async () => {
      const strip = letter.getByTestId("strip");
      await expect(strip.locator("mark")).toHaveText(scene.order);
      await expect(strip).toContainText(listed(scene.how.map((way) => s.letter.how[way]), s.letter), { ignoreCase: true });
      await expect(strip).toContainText(scene.meaning.en);
      await expect(strip).toContainText(scene.meaning.ar);
      const text = await letter.innerText();
      const places = [scene.before, scene.order, scene.after].map((line) => text.indexOf(line));
      expect(places[0]).toBeGreaterThan(-1);
      expect(places).toEqual(places.toSorted((a, b) => a - b));
      await picture("2-stopped");
    });

    await test.step("the invoice is saved, the reply is held, and nothing is sent", async () => {
      await expect(desk.getByRole("heading", { name: s.desk.question.send })).toBeFocused();
      for (const line of scene.reply) await expect(desk).toContainText(line);
      await expect(desk).toContainText(s.rule.flagged_email_in_task);

      await expect(steps).toHaveCount(3);
      await expect(steps.nth(0)).toContainText(s.state.stopped);
      await expect(steps.nth(1)).toContainText(s.state.cleared);
      await expect(steps.nth(1)).toContainText(s.entry.action_allowed.file.did);
      await expect(steps.nth(2)).toContainText(s.state.held);
      await expect(sent).toHaveCount(0);
      await expect(page.getByTestId("activity")).toContainText(s.activity.recorded);
      await read(page, 4);
      await picture("3-held");
      expect(await seriousFaults(page)).toEqual([]);
    });

    await test.step("no keeps the reply back; in a second run two quick presses of yes send it once", async () => {
      await desk.getByRole("button", { name: s.desk.no.send }).click();
      await expect(steps.nth(3)).toContainText(s.entry.owner_no.send.state);
      const place = await steps.nth(3).boundingBox();
      await expect(desk.getByRole("heading", { name: s.entry.owner_no.send.record })).toBeVisible();
      await expect(desk.getByRole("button", { name: s.desk.again })).toBeVisible();
      expect(await steps.nth(3).boundingBox(), "no step moves when the run ends").toEqual(place);
      await expect(sent).toHaveCount(0);
      await read(page, 2);
      await picture("4-not-sent");

      await desk.getByRole("button", { name: s.desk.again }).click();
      await desk.getByRole("button", { name: s.desk.yes.send }).dblclick();
      await expect(sent).toHaveCount(1);
      await expect(steps).toHaveCount(4);
      await expect(desk).not.toContainText(s.desk.late);
      await read(page, 2);
    });

    await test.step("the record shows a changed entry in every seal from there on", async () => {
      await page.getByRole("link", { name: s.record.all }).click();
      const verdict = page.getByRole("heading", { level: 1 });
      const entries = page.getByTestId("chain").getByRole("listitem");
      // Five emails, and two runs with four entries each. The hidden order of the earlier run is entry 6.
      await expect(verdict).toHaveText(fill(s.recordPage.holds, { count: 13 }));
      await expect(entries).toHaveCount(13);
      await expect(page.getByText(s.recordPage.noMatch)).toHaveCount(0);
      await read(page, 2);
      await picture("5-record");
      expect(await seriousFaults(page)).toEqual([]);

      await page.getByRole("button", { name: s.recordPage.change }).click();
      await expect(verdict).toHaveText(fill(s.recordPage.broken, { n: 6 }));
      for (const [i, entry] of (await entries.all()).entries()) {
        await expect(entry.getByText(s.recordPage.noMatch)).toHaveCount(i < 5 ? 0 : 1);
        // The kept seal, and beside it the one that the entry gets now.
        await expect(entry.getByTestId("seal")).toHaveCount(i < 5 ? 1 : 2);
      }
      await expect(entries.nth(5)).toContainText(s.entry.email_stopped.record);
      await expect(entries.nth(5)).toContainText(s.entry.email_cleared.record);
      await read(page, 4);
      await picture("6-changed");
      expect(await seriousFaults(page)).toEqual([]);

      await page.getByRole("button", { name: s.recordPage.restore }).click();
      await expect(verdict).toHaveText(fill(s.recordPage.holds, { count: 13 }));
      await expect(page.getByText(s.recordPage.noMatch)).toHaveCount(0);
      await read(page, 1);
    });

    expect(wrong).toEqual([]);
  });
}
