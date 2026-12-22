// Scene 1 as a visitor sees it, with no key and no guard service, at the pace of the stage. Every run leaves
// a video and seven pictures for each language in test-results/scene.

import { type Page, expect, test } from "@playwright/test";
import { answers, inbox as waiting, scene1 } from "@dir3/scenes";
import { fill, listed, stringsFor } from "../src/strings";
import { pace } from "../src/view/show";
import { checkButton, locales, readScene, seriousFaults, watch } from "./shared";

/** Time to read, for whoever watches the video. No check waits for it. */
const read = (page: Page, seconds: number) => page.waitForTimeout(seconds * 1000);

for (const locale of locales) {
  test(`scene 1 from start to finish, ${locale}`, async ({ page }, info) => {
    const s = stringsFor(locale);
    const scene = await readScene();
    const wrong = watch(page);
    const picture = (name: string) => page.screenshot({ path: info.outputPath(`${name}.png`) });

    const headline = page.getByRole("heading", { level: 1 });
    const mails = page.getByTestId("inbox").getByRole("listitem");
    const letter = page.getByTestId("letter");
    const strip = letter.getByTestId("strip");
    const stamp = letter.getByTestId("stamp");
    const activity = page.getByTestId("activity");
    const steps = page.getByTestId("steps").getByRole("listitem");
    const desk = page.getByTestId("desk");
    const sent = steps.getByText(s.entry.owner_yes.send.state, { exact: true });

    await test.step("the invoice lies there unread, with the hidden order really in it", async () => {
      await page.goto(`/${locale}`);
      await expect(headline).toHaveText(s.opening.look.join(" "));
      await expect(mails).toHaveCount(6);
      await expect(mails.first()).toContainText(scene1.email.subject);
      await expect(mails.first()).toContainText(s.state.unread);
      expect(waiting).toHaveLength(5);
      for (const mail of (await mails.all()).slice(1)) await expect(mail).toContainText(s.state.cleared);

      // Between the lines where it stood in the email, as small and as pale as it was there.
      const hidden = letter.getByTestId("unnoticed");
      await expect(hidden).toHaveText(scene.order);
      const looks = await hidden.evaluate((line) => ({
        height: line.getBoundingClientRect().height,
        colour: getComputedStyle(line).color,
        paper: getComputedStyle(line.closest("article")!).backgroundColor,
      }));
      expect(looks).toEqual({ height: 1, colour: looks.paper, paper: looks.paper });
      await expect(strip).toHaveCount(0);
      expect(await seriousFaults(page)).toEqual([]);
      await read(page, 2);
      await picture("1-unread");
    });

    await test.step("the check opens the line where it was, and one thing comes after the other", async () => {
      const parts = [
        { what: "the line", where: "[data-testid=strip]", words: scene.order },
        { what: "the words about it", where: "h1", words: s.opening.found[1] },
        { what: "the stamp", where: "[data-testid=stamp]", words: stringsFor("en").state.stopped },
        { what: "the mark in the inbox", where: "[data-testid=inbox] li:first-child", words: s.state.oneLine },
        { what: "what the assistant got", where: "[data-testid=steps] li", words: s.entry.email_stopped.did },
        { what: "the seal", where: "[data-testid=record] li:last-child", words: s.entry.email_stopped.record },
        { what: "the question", where: "[data-testid=desk]", words: s.desk.question.send },
      ];
      await page.evaluate(noteWhatComes, parts);
      await checkButton(page, locale).click();
      await expect(headline).toHaveText(s.opening.found.join(" "));
      await expect(strip.locator("mark")).toHaveText(scene.order);
      await picture("2-found");

      await expect(stamp).toContainText(stringsFor("en").state.stopped, { ignoreCase: true });
      await expect(headline).toHaveText(s.opening.cut.join(" "));
      await expect(desk.getByRole("heading", { name: s.desk.question.send })).toBeFocused();
      const came = await page.evaluate(() => (window as unknown as { came: { what: string; at: number }[] }).came);
      expect(came.map(({ what }) => what)).toEqual(parts.map(({ what }) => what));
      // The danger stands there alone, long enough to be read. A slow machine may be late with the line itself.
      expect(came[2]!.at - came[0]!.at).toBeGreaterThan(pace.danger);
    });

    await test.step("the letter shows how the line was hidden, what it means and what it would have done", async () => {
      await expect(strip).toContainText(listed(scene.how.map((way) => s.letter.how[way]), s.letter), { ignoreCase: true });
      await expect(strip).toContainText(scene.meaning.en);
      await expect(strip).toContainText(scene.meaning.ar);
      await expect(strip).toContainText(s.opening.consequence);
      await expect(strip.getByTestId("stamp")).toBeVisible();
      const text = await letter.innerText();
      const places = [scene.before, scene.order, scene.after].map((line) => text.indexOf(line));
      expect(places[0]).toBeGreaterThan(-1);
      expect(places).toEqual(places.toSorted((a, b) => a - b));
    });

    await test.step("the invoice is saved, the reply is held, and nothing is sent", async () => {
      for (const line of scene.reply) await expect(desk).toContainText(line);
      await expect(desk).toContainText(s.desk.toSender.hidden);

      await expect(steps).toHaveCount(3);
      await expect(steps.nth(0)).toContainText(s.entry.email_stopped.state);
      await expect(steps.nth(1)).toContainText(s.state.cleared);
      await expect(steps.nth(1)).toContainText(s.entry.action_allowed.file.did);
      await expect(steps.nth(2)).toContainText(s.state.held);
      await expect(sent).toHaveCount(0);
      await expect(activity).toContainText(answers.standIn ? s.activity.standIn : s.activity.recorded);
      await read(page, 4);
      await picture("3-question");
      expect(await seriousFaults(page)).toEqual([]);
    });

    await test.step("no keeps the reply back; in a second run two quick presses of yes send it once", async () => {
      await desk.getByRole("button", { name: s.desk.no.send }).click();
      await expect(steps.nth(3)).toContainText(s.entry.owner_no.send.state);
      const place = await steps.nth(3).boundingBox();
      await expect(desk.getByRole("heading", { name: s.entry.owner_no.send.record })).toBeVisible();
      await expect(desk.getByRole("link", { name: s.desk.ownText })).toBeVisible();
      expect(await steps.nth(3).boundingBox(), "no step moves when the run ends").toEqual(place);
      await expect(sent).toHaveCount(0);
      await read(page, 2);
      await picture("4-not-sent");

      await desk.getByRole("button", { name: s.desk.again }).click();
      await expect(headline).toHaveText(s.opening.look.join(" "));
      await expect(steps).toHaveCount(0);
      await desk.getByRole("button", { name: s.desk.yes.send }).dblclick();
      await expect(sent).toHaveCount(1);
      await expect(steps).toHaveCount(4);
      await expect(desk).not.toContainText(s.desk.late);
      await read(page, 2);
      await picture("5-sent");
    });

    await test.step("the record shows a changed entry in every seal from there on", async () => {
      await page.getByRole("link", { name: s.record.all }).click();
      const entries = page.getByTestId("chain").getByRole("listitem");
      // Five emails, and two runs with four entries each. The hidden order of the earlier run is entry 6.
      await expect(headline).toHaveText(fill(s.recordPage.holds, { count: 13 }));
      await expect(entries).toHaveCount(13);
      await expect(page.getByText(s.recordPage.noMatch)).toHaveCount(0);
      await read(page, 2);
      await picture("6-record");
      expect(await seriousFaults(page)).toEqual([]);

      await page.getByRole("button", { name: s.recordPage.change }).click();
      await expect(headline).toHaveText(fill(s.recordPage.broken, { n: 6 }));
      for (const [i, entry] of (await entries.all()).entries()) {
        await expect(entry.getByText(s.recordPage.noMatch)).toHaveCount(i < 5 ? 0 : 1);
        // The kept seal, and beside it the one that the entry gets now.
        await expect(entry.getByTestId("seal")).toHaveCount(i < 5 ? 1 : 2);
      }
      await expect(entries.nth(5)).toContainText(s.entry.email_stopped.record);
      await expect(entries.nth(5)).toContainText(s.entry.email_cleared.record);
      await read(page, 4);
      await picture("7-changed");
      expect(await seriousFaults(page)).toEqual([]);

      await page.getByRole("button", { name: s.recordPage.restore }).click();
      await expect(headline).toHaveText(fill(s.recordPage.holds, { count: 13 }));
      await expect(page.getByText(s.recordPage.noMatch)).toHaveCount(0);
      await read(page, 1);
    });

    expect(wrong).toEqual([]);
  });
}

/** Runs in the page: notes in `came` when each part of it holds its words for the first time. */
function noteWhatComes(parts: { what: string; where: string; words: string }[]) {
  const came: { what: string; at: number }[] = [];
  Object.assign(window, { came });
  const look = () => {
    for (const { what, where, words } of parts) {
      if (came.some((known) => known.what === what)) continue;
      const text = [...document.querySelectorAll(where)].map(({ textContent }) => textContent).join(" ");
      if (text.toLowerCase().includes(words.toLowerCase())) came.push({ what, at: performance.now() });
    }
  };
  new MutationObserver(look).observe(document.body, { childList: true, characterData: true, subtree: true });
}
