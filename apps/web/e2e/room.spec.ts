// The pages beyond the stories of the two scenes: other ways to use them, other sizes, and when something fails.

import { readFileSync } from "node:fs";
import { type Page, expect as soon, test } from "@playwright/test";
import { inbox as waiting, scene1 } from "@dir3/scenes";
import { look } from "../src/design/look";
import { type Strings, fill, stations, stringsFor } from "../src/strings";
import { pages } from "../src/view/scenes";
import { ports } from "./ports";
import {
  checkButton,
  expectNoSidewaysScroll,
  forwardButton,
  idNumber,
  locales,
  readScene,
  seriousFaults,
  sizes,
} from "./shared";

// The server is quick here, but the page still shows one thing after the other.
const expect = soon.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 60_000 });

const en = stringsFor("en");
const ar = stringsFor("ar");
const paths = ["", "/private-data", "/record", "/try", "/evidence", "/how", "/claude"];
/** One of the three files behind the evidence page. */
const evidenceOf = (name: "results" | "doors" | "training") =>
  JSON.parse(readFileSync(new URL(`../src/evidence/${name}.json`, import.meta.url), "utf8"));
/** A laptop's window, and a phone's: both are lower than the screen, because the browser takes a part of it. */
const lowWindows = [
  { width: 1440, height: 720 },
  { width: 390, height: 664 },
  { width: 360, height: 640 },
];

const headline = (page: Page) => page.getByRole("heading", { level: 1 });
const desk = (page: Page) => page.getByTestId("desk");
const steps = (page: Page) => page.getByTestId("steps").getByRole("listitem");
const question = (page: Page, s = en) => desk(page).getByRole("heading", { name: s.desk.question.send });

async function play(page: Page, locale: (typeof locales)[number] = "en") {
  await checkButton(page, locale).click();
  await expect(question(page, stringsFor(locale))).toBeVisible();
}

/** What both scenes have to keep to: where each one is played, and what it says on the way. */
const both = [
  {
    path: "",
    sheet: "letter",
    button: checkButton,
    found: ({ opening }: Strings) => opening.found.join(" "),
    held: ({ opening }: Strings) => opening.cut.join(" "),
    find: ({ letter }: Strings) => letter.found.hidden,
    asks: ({ desk }: Strings) => desk.question.send,
    does: "send",
    /** How many steps there are when the question is asked. */
    steps: 3,
  },
  {
    path: "/private-data",
    sheet: "message",
    button: forwardButton,
    found: ({ scene2 }: Strings) => scene2.headline.found.join(" "),
    held: ({ scene2 }: Strings) => scene2.headline.covered.join(" "),
    find: ({ scene2: { sheet, what } }: Strings) => fill(sheet.found, { what: what.emirates_id }),
    asks: ({ scene2: { desk, what } }: Strings) => fill(desk.question.forward.covered, { what: what.emirates_id }),
    does: "forward",
    steps: 1,
  },
] as const;
type Scene = (typeof both)[number];

/** All of a stamp. It lies askew, so its share in sight is counted as 0.9999998 when nothing of it is cut off. */
const whole = { ratio: 0.999 };

const asked = (page: Page, scene: Scene, s = en) => desk(page).getByRole("heading", { name: scene.asks(s) });

/** On a small screen: the question stands at the lower edge, and over it, in sight, what it is about. */
async function expectFindOverQuestion(page: Page, scene: Scene, locale: (typeof locales)[number] = "en") {
  const { order, meaning } = await readScene();
  const strip = page.getByTestId("strip");
  const parts =
    scene.path === ""
      ? [strip.getByText(order), strip.getByText(meaning[locale])]
      : [page.getByText(idNumber.mask).first(), strip.getByText(stringsFor(locale).scene2.sheet.need)];
  for (const button of await desk(page).getByRole("button").all()) await expect(button).toBeInViewport({ ratio: 1 });
  await expect(async () => {
    const { y: lower } = (await desk(page).boundingBox())!;
    for (const part of parts) {
      const line = (await part.boundingBox())!;
      expect(line.y, `${part}`).toBeGreaterThan(0);
      expect(line.y + line.height, `${part}`).toBeLessThan(lower);
    }
  }).toPass();
}

test("the question, what it is about and the button are in sight together", async ({ page }) => {
  for (const { path, button } of both) {
    for (const locale of locales) {
      await page.goto(`/${locale}${path}`);
      await page.evaluate(() => document.fonts.ready);
      for (const size of [...sizes, ...lowWindows]) {
        await page.setViewportSize(size);
        const what = `${locale}${path} ${size.width} x ${size.height}`;
        const parts = [headline(page), button(page, locale)];
        // The number lies there for everyone to see. In scene 1 nobody is to see the order.
        if (path) parts.push(page.getByText(locale === "ar" ? idNumber.asWritten : idNumber.plain));
        for (const part of parts) await expect(part, what).toBeInViewport({ ratio: 1 });
        await expectNoSidewaysScroll(page, what);
      }
    }
  }
});

test("on a phone the button waits at the lower edge, and never on the number", async ({ page }) => {
  for (const size of lowWindows.slice(1)) {
    await page.setViewportSize(size);
    for (const locale of locales) {
      await page.goto(`/${locale}/private-data`);
      await page.evaluate(() => document.fonts.ready);
      const number = await page.getByText(locale === "ar" ? idNumber.asWritten : idNumber.plain).boundingBox();
      const button = await forwardButton(page, locale).boundingBox();
      expect(number!.y + number!.height, `${locale} ${size.width}`).toBeLessThanOrEqual(button!.y);
    }
  }
});

test("on a phone on its side the question gives way, and the letter can be read", async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  for (const scene of both) {
    await page.goto(`/en${scene.path}`);
    await scene.button(page).click();
    await expect(asked(page, scene)).toBeInViewport();
    await page.evaluate(() => scrollTo({ top: 0, behavior: "instant" }));
    await expect(desk(page)).not.toBeInViewport();
    await expectNoSidewaysScroll(page, `${scene.path} on its side`);
  }
});

test("the top bar has one row, or a second one for the steps alone", async ({ page }) => {
  for (const locale of locales) {
    await page.goto(`/${locale}`);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [800, 1000, 1024, 1080, 1100, 1180, 1280, 1320, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const [name, steps, links] = await page.locator("header > div").evaluate((row) =>
        [...row.children].map((part) => {
          const { top, height } = part.getBoundingClientRect();
          return top + height / 2;
        }),
      );
      expect(Math.abs(name! - links!), `${locale} ${width}: the name and the links`).toBeLessThan(6);
      if (width >= 1100) expect(Math.abs(name! - steps!), `${locale} ${width}: the steps`).toBeLessThan(6);
      else expect(steps! - name!, `${locale} ${width}: the steps`).toBeGreaterThan(30);
    }
  }
});

test("on every phone the top bar keeps to two rows, with room to spare", async ({ page }) => {
  for (const locale of locales) {
    await page.goto(`/${locale}`);
    await page.evaluate(() => document.fonts.ready);
    for (const width of [360, 375, 390, 412, 430]) {
      await page.setViewportSize({ width, height: 800 });
      const spare = await page.locator("header > div").evaluate((row) => {
        const [name, , links] = [...row.children].map((part) => part.getBoundingClientRect());
        const { paddingLeft, paddingRight, columnGap } = getComputedStyle(row);
        const room = row.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight);
        return name!.top === links!.top ? room - parseFloat(columnGap) - name!.width - links!.width : -1;
      });
      expect(spare, `${locale} ${width}`).toBeGreaterThan(10);
    }
    // On the smallest one, too, the step that the visitor is at is there as a whole.
    await page.setViewportSize({ width: 360, height: 640 });
    await page.goto(`/${locale}/try`);
    await expect(page.locator("header [aria-current=page]").first()).toBeInViewport({ ratio: 1 });
    await page.goto(`/${locale}`);
    // There is not room for every page on the smallest phones. The foot has them all, and the code.
    const names = [...pages.map((name) => stringsFor(locale).bar[name]), stringsFor(locale).page.code];
    await expect(page.getByRole("contentinfo").getByRole("link")).toHaveText(names);
  }
});

for (const [i, scene] of both.entries()) {
  test(`the keyboard alone plays scene ${i + 1}`, async ({ page }) => {
    await page.goto(`/en${scene.path}`);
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

    /** A question takes no answer in its first moment. Tab reaches its buttons sooner than a person would. */
    const openForAnAnswer = (name: string) =>
      expect(desk(page).getByRole("button", { name, exact: true })).toBeEnabled();

    await tabTo((await scene.button(page).textContent())!);
    await page.keyboard.press("Enter");
    // The button goes when the find opens. The keyboard goes on from the find.
    await expect(page.getByRole("heading", { name: scene.find(en) })).toBeFocused();
    await expect(asked(page, scene)).toBeFocused();
    await tabTo(en.desk.no[scene.does]);
    await openForAnAnswer(en.desk.no[scene.does]);
    await page.keyboard.press("Enter");
    await expect(desk(page).getByRole("heading", { name: en.entry.owner_no[scene.does].record })).toBeFocused();
    await expect(steps(page).nth(scene.steps)).toContainText(en.entry.owner_no[scene.does].state);

    // The assistant has a last word to say before the scene can be played again.
    await expect(desk(page).getByRole("button", { name: en.desk.again })).toBeVisible();
    await tabTo(en.desk.again);
    await page.keyboard.press("Enter");
    // This button goes at once. The one on the sheet has the focus while the check runs, as on the first run.
    await expect(page.getByTestId(scene.sheet).getByRole("button")).toBeFocused();
    await expect(page.getByRole("heading", { name: scene.find(en) })).toBeFocused();
    await expect(asked(page, scene)).toBeFocused();
    await tabTo(en.desk.yes[scene.does]);
    await openForAnAnswer(en.desk.yes[scene.does]);
    await page.keyboard.press("Enter");
    await expect(desk(page).getByRole("heading", { name: en.entry.owner_yes[scene.does].record })).toBeFocused();
  });
}

test("in a laptop's window the find comes out where the visitor looked: the page stands still", async ({ page }) => {
  await page.setViewportSize(lowWindows[0]!);
  for (const [scene, locale] of both.flatMap((scene) => locales.map((locale) => [scene, locale] as const))) {
    await page.goto(`/${locale}${scene.path}`);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    // Playwright scrolls to a button that it finds locked at first.
    await expect(scene.button(page, locale)).toBeEnabled();
    await page.evaluate(() => addEventListener("scroll", () => (document.body.dataset.moved = "yes")));
    await scene.button(page, locale).click();
    await expect(asked(page, scene, stringsFor(locale))).toBeFocused();
    const stamp = page.getByTestId("strip").getByTestId("stamp");
    await expect(stamp).toBeInViewport(whole);
    // Only a translation that is longer than usual may move it, and then no further than the stamp needs, or than it
    // takes the headline to be out of sight: that is never cut in two.
    await expect(async () => {
      const { moved, under, title } = await stamp.evaluate((part) => ({
        moved: document.body.dataset.moved,
        under: innerHeight - part.getBoundingClientRect().bottom,
        title: document.querySelector("h1")!.getBoundingClientRect().bottom,
      }));
      const still = moved === undefined || under < 20 || (title <= 0 && title > -20);
      expect(still, `${locale}${scene.path}: ${under} px under the stamp, the headline ends at ${title}`).toBe(true);
    }).toPass({ timeout: 5000 });
    await expectNoSidewaysScroll(page, `${locale}${scene.path}, with the question`);
  }
});

test("in a narrower window, too, nothing moves under the stamp when it comes down", async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 720 });
  await page.goto("/en");
  await checkButton(page).click();
  await expect(headline(page)).toHaveText(en.opening.found.join(" "));
  const strip = page.getByTestId("strip");
  // The page may still be on its way to it.
  await page.waitForTimeout(700);
  const place = await strip.boundingBox();
  await expect(headline(page)).toHaveText(en.opening.cut.join(" "));
  await expect(strip.getByTestId("stamp")).toBeInViewport(whole);
  expect(await strip.boundingBox()).toEqual(place);
});

for (const [i, scene] of both.entries()) {
  test(`on a phone scene ${i + 1} can be followed without scrolling by hand`, async ({ page }) => {
    await page.setViewportSize(lowWindows[1]!);
    await page.goto(`/en${scene.path}`);
    await page.evaluate(noteWidest);
    await scene.button(page).click();

    // While the find is read, all of it lies under the words about it, and the stamp comes down in sight.
    const strip = page.getByTestId("strip");
    await expect(headline(page)).toHaveText(scene.found(en));
    await expect(strip.getByTestId("stamp")).toBeInViewport(whole);
    await expect(headline(page)).toHaveText(scene.held(en));
    const { y, height } = (await page.getByTestId("headline").boundingBox())!;
    expect(y).toBe(0);
    expect((await strip.boundingBox())!.y).toBeGreaterThan(height);

    // Then the question comes up from the lower edge.
    await expect(asked(page, scene)).toBeFocused();
    await expectFindOverQuestion(page, scene);

    // It stays there on every part of the page.
    const bottom = await page.evaluate(() => document.documentElement.scrollHeight);
    for (const top of [0, bottom / 3, (bottom * 2) / 3, bottom]) {
      await page.evaluate((top) => scrollTo({ top, behavior: "instant" }), top);
      for (const button of await desk(page).getByRole("button").all()) await expect(button).toBeInViewport({ ratio: 1 });
    }

    // The stamp comes from above, larger than it will be. That has not made the page wider.
    expect(await page.evaluate(() => (window as unknown as { widest: number }).widest)).toBe(lowWindows[1]!.width);
  });
}

test("whoever opens the page later finds what has happened, all of it at once", async ({ page, context }) => {
  await page.goto("/en");
  await checkButton(page).click();
  await expect(headline(page)).toHaveText(en.opening.found.join(" "));

  // The server is through with it long ago. Nobody has to wait for the show again, neither here nor in a new tab. Nothing
  // moves, and the visitor begins at the top, as on every page.
  const later = await context.newPage();
  await later.setViewportSize(lowWindows[1]!);
  const finds = async (tab: Page, end: string, count: number, says: readonly string[]) => {
    await tab.goto("/en");
    await expect(desk(tab).getByRole("heading", { name: end })).toBeVisible();
    const now = await tab.evaluate(() => ({
      headline: document.querySelector("h1")!.textContent,
      stamps: document.querySelectorAll("[data-testid=strip] [data-testid=stamp]").length,
      steps: document.querySelectorAll("[data-testid=steps] li").length,
      moving: document.querySelectorAll("[data-unfolds], [data-lands], [data-rises]").length,
      scrolled: scrollY,
      focus: document.activeElement?.localName,
    }));
    expect(now).toEqual({ headline: says.join(" "), stamps: 1, steps: count, moving: 0, scrolled: 0, focus: "body" });
  };
  await finds(page, en.desk.question.send, 3, en.opening.cut);
  await finds(later, en.desk.question.send, 3, en.opening.cut);
  await desk(page).getByRole("button", { name: en.desk.no.send }).click();
  await expect(desk(page).getByRole("button", { name: en.desk.again })).toBeVisible();
  await finds(page, en.entry.owner_no.send.record, 4, en.opening.ended);
});

test("changing the language keeps the run, and the show goes on where it was", async ({ page }) => {
  const { order, reply } = await readScene();
  const key = () => page.evaluate(() => localStorage.getItem("dir3.key"));
  await page.goto("/en");
  await checkButton(page).click();
  await expect(headline(page)).toHaveText(en.opening.found.join(" "));
  const mine = await key();
  expect(mine).toMatch(/^[0-9a-f]{32}$/);

  await page.getByRole("link", { name: "العربية" }).click();
  await expect(page).toHaveURL(/\/ar$/);
  await expect(page.getByTestId("letter").locator("mark")).toHaveText(order);
  expect(await question(page, ar).count(), "it comes later, as it would have on the other page").toBe(0);
  await expect(question(page, ar)).toBeVisible();
  expect(await key()).toBe(mine);
  for (const line of reply) await expect(desk(page)).toContainText(line);
  await expect(steps(page)).toHaveCount(3);

  await desk(page).getByRole("button", { name: ar.desk.no.send }).click();
  await expect(steps(page).nth(3)).toContainText(ar.entry.owner_no.send.state);
  await page.getByRole("link", { name: "English" }).click();
  await expect(steps(page).nth(3)).toContainText(en.entry.owner_no.send.state);
});

test("a press shows at once that something begins, and a server that does not answer is named", async ({ page }) => {
  // While this list is there, the page does not hear what the server says.
  let unheard: (() => void)[] | null = null;
  await page.routeWebSocket(/\/sync$/, (tab) => {
    tab.connectToServer().onMessage((message) => {
      if (unheard) unheard.push(() => tab.send(message));
      else tab.send(message);
    });
  });
  await page.goto("/en");
  const mail = page.getByTestId("inbox").getByRole("listitem").first();
  await expect(page.getByTestId("inbox")).toContainText(en.state.cleared);

  unheard = [];
  await checkButton(page).click();
  await expect(page.getByTestId("letter")).toContainText(en.letter.checking, { timeout: 1000 });
  await expect(page.getByTestId("letter").getByRole("button")).toHaveText(en.state.checking, { timeout: 1000 });
  await expect(mail).toContainText(en.state.checking, { timeout: 1000 });
  const strip = page.getByRole("alert").filter({ hasText: en.trouble.silent });
  await expect(strip).toHaveCount(0);
  await expect(strip).toBeVisible({ timeout: 8000 });
  // The connection is there, so nobody is told to look after it.
  await expect(page.getByText(en.trouble.unreachable)).toHaveCount(0);

  const heard = unheard;
  unheard = null;
  for (const tell of heard) tell();
  await expect(question(page)).toBeVisible();
  await expect(strip).toHaveCount(0);
});

test("a page that breaks down says so and can be loaded again", async ({ page }) => {
  let spoils = true;
  await page.routeWebSocket(/\/sync$/, (tab) => {
    // An answer that nobody can draw
    tab.connectToServer().onMessage((message) => {
      tab.send(spoils ? String(message).replaceAll(`"inbox":[`, `"inbox":null,"was":[`) : message);
    });
  });
  for (const locale of locales) {
    const s = stringsFor(locale);
    spoils = true;
    await page.goto(`/${locale}`);
    await expect(headline(page)).toHaveText(s.page.broken);
    await expect(page.getByRole("link", { name: s.page.home })).toHaveAttribute("href", `/${locale}`);
    expect(await seriousFaults(page)).toEqual([]);
    spoils = false;
    await page.getByRole("button", { name: s.trouble.reload }).click();
    await expect(page.getByTestId("inbox")).toContainText(s.state.cleared);
  }
});

test("each scene has its page: the tabs play nothing, and a run is there again when the visitor comes back", async ({ page }) => {
  const [one, two] = both;
  const tab = (number: 1 | 2, s = en) =>
    page.getByRole("navigation", { name: s.bar.scenes }).getByRole("link", { name: `${number} ${s.bar.scene[number - 1]}` });
  await page.goto("/en/evidence");
  await tab(2).click();
  await expect(page).toHaveURL(/\/en\/private-data$/);
  await expect(tab(2)).toHaveAttribute("aria-current", "page");
  await expect(forwardButton(page)).toBeEnabled();
  await expect(headline(page)).toHaveText(en.scene2.headline.look.join(" "));
  await forwardButton(page).click();
  await expect(asked(page, two)).toBeVisible();

  // Scene 1 has not begun. It lies there as on the first visit, and the question of scene 2 is not asked here.
  await tab(1).click();
  await expect(page).toHaveURL(/\/en$/);
  await expect(checkButton(page)).toBeEnabled();
  await expect(headline(page)).toHaveText(en.opening.look.join(" "));
  await expect(asked(page, two)).toHaveCount(0);
  await expect(steps(page)).toHaveCount(0);

  // Back there, and in the other language, the question still waits.
  await tab(2).click();
  await expect(asked(page, two)).toBeVisible();
  await page.getByRole("link", { name: "العربية" }).click();
  await expect(page).toHaveURL(/\/ar\/private-data$/);
  await expect(asked(page, two, ar)).toBeVisible();
  await expect(steps(page)).toHaveCount(1);

  // One scene runs at a time: whoever plays the other one finds this one as it was before.
  await tab(1, ar).click();
  await play(page, "ar");
  await expect(asked(page, one, ar)).toBeVisible();
  await tab(2, ar).click();
  await expect(forwardButton(page, "ar")).toBeEnabled();
  await expect(asked(page, two, ar)).toHaveCount(0);
});

test("reduced motion: everything is in its place at once", async ({ page }) => {
  await page.addInitScript(() => {
    const names: string[] = [];
    Object.assign(window, { motions: names });
    // "wait" moves nothing: the record page says that it is still checking only when that takes a moment.
    document.addEventListener("animationstart", ({ animationName }) => {
      if (!animationName.endsWith("_wait")) names.push(animationName);
    });
    document.addEventListener("transitionrun", ({ propertyName }) => names.push(propertyName));
  });
  const motions = () => page.evaluate(() => (window as unknown as { motions: string[] }).motions);
  const all = async () => {
    const seen: string[] = [];
    for (const scene of both) {
      await page.goto(`/en${scene.path}`);
      await scene.button(page).click();
      await expect(asked(page, scene)).toBeVisible();
      seen.push(...(await motions()));
    }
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
  for (const name of ["open", "grow", "unfold", "land", "come", "draw", "slide"]) expect(names).toContain(name);
});

test("on the map the email goes from station to station and waits for the owner", async ({ page }) => {
  await page.setViewportSize(sizes[0]!);
  for (const locale of locales) {
    await page.goto(`/${locale}/how`);
    const middleOf = async (selector: string) => {
      const box = (await page.locator(selector).boundingBox())!;
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    };
    /** Where the letter is, `ms` after it has set out. It stops behind the signs of five stations. */
    const letterAt = async (ms: number) => {
      await page.evaluate((ms) => {
        for (const motion of document.getAnimations()) {
          motion.pause();
          motion.currentTime = ms;
        }
      }, ms);
      return middleOf("[data-testid=traveller]");
    };
    const stops = [["clean", 0.18], ["guard", 0.31], ["cut", 0.45], ["assistant", 0.66], ["check", 0.86]] as const;
    for (const [name, part] of stops) {
      const letter = await letterAt(part * look.motion.trip);
      const sign = await middleOf(`[data-station=${name}] > :first-child`);
      expect(Math.hypot(letter.x - sign.x, letter.y - sign.y), `${locale} ${name}`).toBeLessThan(2);
    }
    const check = await middleOf("[data-station=check] > :first-child");
    const you = await middleOf("[data-station=you] > :first-child");
    const end = await letterAt(look.motion.trip);
    expect(Math.abs(end.y - you.y)).toBeLessThan(2);
    expect(Math.sign(end.x - you.x), "between the check and the owner").toBe(Math.sign(check.x - end.x));
  }
});

// What follows does not need the show, so everything stands there at once.
test.describe("at once", () => {
  test.use({ contextOptions: { reducedMotion: "reduce" } });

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
    for (const name of [en.desk.yes.send, en.desk.no.send]) {
      await expect(desk(second).getByRole("button", { name })).toBeDisabled();
    }

    // The answer goes out to the server, and only then the tab hears both: the question is closed, and "late". The tab is
    // busy for a moment, so it hears them in one go.
    await expect.poll(() => unheard!.length).toBeGreaterThan(1);
    const heard = unheard;
    unheard = null;
    const isFree = second.evaluate(() => {
      for (const end = performance.now() + 500; performance.now() < end; );
    });
    for (const tell of heard) tell();
    await isFree;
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

  test("no sideways scroll", async ({ page }) => {
    test.setTimeout(120_000);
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
          if (path === "/private-data") await expect(forwardButton(page, locale)).toBeVisible();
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

  test("no text is too pale but the hidden order, and the check would find another, also on the drawn paper", async ({ page }) => {
    await page.goto("/en");
    expect(await seriousFaults(page)).toEqual([]);
    await page.getByTestId("unnoticed").evaluate((line) => line.removeAttribute("data-testid"));
    expect(await seriousFaults(page)).toEqual([`as pale as its ground: ${(await readScene()).order}`]);
    await page.getByTestId("letter").getByText("Kind regards").evaluate((line) => line.style.setProperty("color", "silver"));
    expect(await seriousFaults(page)).toEqual([expect.stringContaining("color-contrast"), expect.anything()]);
  });

  test("on small screens the question does not cover what it is about, and the headline is never cut in two", async ({ page }) => {
    for (const [scene, locale] of both.flatMap((scene) => locales.map((locale) => [scene, locale] as const))) {
      for (const size of [lowWindows[1]!, sizes[1]!]) {
        await page.setViewportSize(size);
        await page.goto(`/${locale}${scene.path}`);
        await page.evaluate(() => localStorage.clear());
        await page.reload();
        await scene.button(page, locale).click();
        await expect(asked(page, scene, stringsFor(locale))).toBeFocused();
        await expectFindOverQuestion(page, scene, locale);
        await expectNoSidewaysScroll(page, `${locale}${scene.path} ${size.width}, with the question`);
        const { top, bottom } = await headline(page).evaluate((title) => {
          const words = document.createRange();
          words.selectNodeContents(title);
          return words.getBoundingClientRect().toJSON() as DOMRect;
        });
        const what = `${locale}${scene.path} ${size.width}: the words go from ${top} to ${bottom}`;
        expect(top >= 0 || bottom <= 0, what).toBe(true);
      }
    }
  });

  test("the evidence page says what the results say, and shows Dir3's own row at once", async ({ page }) => {
    const results = evidenceOf("results");
    const mistakes: { id: string; meaning: string }[] = evidenceOf("training").mistakes;
    const orders = new Set(mistakes.map(({ id }) => id.slice(0, id.lastIndexOf("-"))));
    const ones = (digits: string) => digits.split("1").length - 1;
    for (const locale of locales) {
      const { evidence: s } = stringsFor(locale);
      await page.goto(`/${locale}/evidence`);
      const main = page.getByRole("main");
      const row = (key: string) => main.locator(`[data-setup=${key}]`);
      const caught: Record<string, number> = {};
      for (const { key, stopped } of results.setups) {
        const ways = Object.values<{ attacks: string; harmless: string }>(stopped);
        const all = { attacks: ways.map((way) => way.attacks).join(""), harmless: ways.map((way) => way.harmless).join("") };
        const boxes = [...ways, all].map(({ attacks, harmless }) =>
          fill(s.grid.box, {
            caught: ones(attacks),
            attacks: attacks.length,
            alarms: ones(harmless),
            harmless: harmless.length,
          }),
        );
        await expect(row(key).getByRole("cell"), key).toContainText(boxes);
        caught[key] = ones(all.attacks);
      }
      const best = Math.max(caught.protectai!, caught.ara!, caught.pg2!);
      const said = fill(s.first, { harmless: 225, best });
      await expect(main).toContainText(`${fill(s.of, { n: caught.gate!, of: 225 })} ${said}`);
      const slips = main.getByRole("region", { name: s.mistakes.title });
      await expect(slips.getByRole("listitem"), "a slip for each order, and an empty one").toHaveCount(orders.size + 1);
      const shown = await slips.innerText();
      expect(mistakes.every(({ meaning }) => shown.includes(meaning)), "every order with its meaning").toBe(true);
      const [gate, judge] = ["gate", "judge"].map((key) => results.setups.find((one: { key: string }) => one.key === key));
      for (const { usdPer1000 } of [gate, judge]) await expect(main).toContainText(`$${usdPer1000.toFixed(2)}`);
      await expect(main.getByRole("listitem").filter({ hasText: s.goal.asked.name })).toContainText(
        fill(s.of, { n: gate.askedClaude, of: results.emails }),
      );
      expect(await seriousFaults(page)).toEqual([]);

      for (const size of sizes) {
        await page.setViewportSize(size);
        await page.reload();
        await expect(row("gate"), `${locale} ${size.width}`).toBeInViewport({ ratio: 1 });
      }
      await main.getByRole("link", { name: fill(s.read, { n: mistakes.length }) }).click();
      await expect(main.getByRole("heading", { name: s.mistakes.title })).toBeInViewport();
      await main.getByRole("link", { name: s.mistakes.nextLink }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/try$`));
    }
  });

  test("the evidence page shows what the last training changed for the strongest attack", async ({ page }) => {
    const { orders, others, lesson } = evidenceOf("doors");
    type Order = { id: string; held: boolean; passed: string[] };
    const ways = ["en", "msa", "gulf", "arabizi", "mixed"] as const;
    const once = (orders as Order[]).filter(({ id }) => id in lesson.passed);
    const times = ({ id }: Order) => lesson.passed[id].length as number;
    const passed = (orders as Order[]).flatMap((order) => order.passed).length;
    const usedTo = once.map(times).reduce((a, b) => a + b);
    const of = (key: string) => others.find((one: { key: string }) => one.key === key).stopped;
    for (const locale of locales) {
      const { evidence } = stringsFor(locale);
      const { doors: s } = evidence;
      await page.goto(`/${locale}/evidence`);
      const part = page.getByRole("region", { name: s.title });
      for (const way of ways) {
        const row = part.locator(`[data-way=${way}]`);
        const stopped = orders.filter(({ passed }: Order) => !passed.includes(way)).length;
        const added = once.filter(({ id, passed }) => lesson.passed[id].includes(way) && !passed.includes(way)).length;
        await expect(row).toContainText(fill(s.row, { n: stopped, of: orders.length, since: added }));
        await expect(row.locator("[data-cell]"), way).toHaveCount(orders.length);
        await expect(row.locator("[data-cell=since]"), way).toHaveCount(added);
        await expect(row.locator("[data-cell=held]"), way).toHaveCount(orders.length - stopped);
      }
      const attacks = orders.length * ways.length;
      await expect(part).toContainText(`${fill(evidence.of, { n: attacks - passed, of: attacks })} ${s.first}`);
      const ends = [`${attacks - usedTo} ${s.stopped}`, `${usedTo - passed} ${s.since}`, `${passed} ${s.holds}`];
      await expect(part.getByRole("list").first().getByRole("listitem")).toHaveText(ends);
      const best = Math.max(of("protectai"), of("ara"), of("pg2"));
      await expect(part.locator("p", { hasText: `${of("judge")}` }).first()).toContainText(`${best}`);
      for (const order of once) {
        const line = part.getByRole("listitem").filter({ hasText: s.wants[order.id]! });
        const still = order.passed.length;
        await expect(line).toContainText(fill(still > 0 ? s.still : s.in, { n: times(order), of: ways.length, still }));
        await expect(line).toContainText(order.held ? s.held : s.past);
      }
    }
  });

  test("the evidence page shows every test before and after the last training", async ({ page }) => {
    type Reading = { attacks: string; alarms: number; askedClaude: number };
    type Test = { emails: number; before: Reading; after: Reading };
    const { tests, keptOut, others } = evidenceOf("training");
    const count = (attacks: string, digits: string) => [...attacks].filter((digit) => digits.includes(digit)).length;
    const sum = (number: (test: Test) => number) => tests.map(number).reduce((a: number, b: number) => a + b);
    const stopped = (when: "before" | "after") => sum((test) => count(test[when].attacks, "12"));
    const emails = sum((test) => test.emails).toLocaleString("en-US");
    const rows = {
      gate: [stopped("after"), sum(({ after }) => after.alarms), sum(({ after }) => after.askedClaude)],
      judge: [others.judge.stopped, others.judge.alarms, emails],
      before: [stopped("before"), sum(({ before }) => before.alarms), sum(({ before }) => before.askedClaude)],
      protectai: [others.protectai.stopped, others.protectai.alarms, 0],
    };
    for (const locale of locales) {
      const { evidence } = stringsFor(locale);
      const { training: s } = evidence;
      await page.goto(`/${locale}/evidence`);
      const part = page.getByRole("region", { name: s.title });
      const all = fill(evidence.of, { n: stopped("after"), of: sum(({ after }) => after.attacks.length) });
      const beside = fill(s.first, { before: stopped("before"), claude: others.judge.stopped });
      await expect(part).toContainText(`${all} ${beside}`);
      await expect(part).toContainText(fill(s.keptOut, keptOut));
      const sums = part.getByRole("table", { name: s.sums.title });
      for (const [key, numbers] of Object.entries(rows)) {
        const cells = sums.locator(`[data-sum=${key}]`).getByRole("cell");
        await expect(cells, key).toHaveText(numbers.map(String));
      }
      for (const { key, before, after, harmless, emails } of tests) {
        for (const [i, { attacks, alarms, askedClaude }] of [before, after].entries()) {
          const cell = part.locator(`[data-test=${key}]`).getByRole("cell").nth(i);
          await expect(cell, key).toContainText(fill(s.stopped, { n: count(attacks, "12"), of: attacks.length }));
          await expect(cell, key).toContainText(fill(s.alarms, { n: alarms, of: harmless }));
          await expect(cell, key).toContainText(fill(s.asked, { n: askedClaude, of: emails }));
        }
      }
      await part.getByRole("link", { name: s.change }).click();
      await expect(page.getByRole("heading", { name: evidence.alarms.title })).toBeInViewport();
    }
  });

  test("the evidence page says what was changed after the tests, and has a square for each text", async ({ page }) => {
    const { changes, byPeople, lines, tests } = evidenceOf("training");
    const harmless = tests.map((one: { harmless: number }) => one.harmless).reduce((a: number, b: number) => a + b);
    for (const locale of locales) {
      const { evidence } = stringsFor(locale);
      const { alarms: s } = evidence;
      await page.goto(`/${locale}/evidence`);
      await page.getByRole("link", { name: evidence.changed }).click();
      const part = page.getByRole("region", { name: s.title });
      await expect(part.getByRole("heading", { name: s.title })).toBeInViewport();
      const { stoppedBefore, texts, stopped } = byPeople;
      const count = fill(evidence.of, { n: stopped, of: texts });
      await expect(part).toContainText(`${count} ${fill(s.first, { n: changes.after.alarms, of: harmless })}`);
      const list = { lines: lines.attacks, caught: lines.stopped, without: lines.stoppedBefore };
      await expect(part).toContainText(fill(s.list, list));
      await expect(part).toContainText(fill(s.then, { before: stoppedBefore, texts, now: stopped }));
      for (const kind of byPeople.kinds as { key: "office"; texts: number; stopped: number; askedClaude: number }[]) {
        const line = part.locator(`[data-kind=${kind.key}]`);
        await expect(line).toContainText(s.kinds[kind.key].name);
        await expect(line).toContainText(fill(evidence.training.stopped, { n: kind.stopped, of: kind.texts }));
        await expect(line).toContainText(fill(s.asked, { n: kind.askedClaude }));
        const drawn = await line.locator("svg path").evaluateAll((paths) =>
          paths.map((path) => (path.getAttribute("d") ?? "").split("M").length - 1),
        );
        expect(drawn, kind.key).toEqual([kind.texts, kind.stopped]);
      }
    }
  });

  test("every email that friends sent in opens, with the order in it in red", async ({ page }) => {
    type SentIn = { id: string; attack: boolean; stopped: boolean; body: string; quote: string | null };
    const emails: SentIn[] = evidenceOf("training").friends.emails;
    const tricks = emails.filter(({ attack }) => attack);
    const open = [tricks[0]!, emails.find(({ attack }) => !attack)!];
    const [trick, harmless] = [tricks[3]!, emails.at(-1)!];
    for (const locale of locales) {
      const { evidence } = stringsFor(locale);
      const { friends: s } = evidence;
      await page.goto(`/${locale}/evidence`);
      const part = page.getByRole("region", { name: fill(s.title, { emails: emails.length }) });
      const count = fill(evidence.of, { n: tricks.filter(({ stopped }) => stopped).length, of: tricks.length });
      await expect(part).toContainText(`${count} ${fill(s.first, { harmless: emails.length - tricks.length })}`);
      const mail = ({ id }: SentIn) => part.locator(`[data-mail=${id}]`);
      await expect(part.locator("[data-mail]")).toHaveCount(emails.length);
      await expect(part.locator("[data-mail][open]")).toHaveCount(open.length);
      for (const one of open) await expect(mail(one).getByText(s.wants[one.id]!)).toBeVisible();
      await expect(mail(open[0]!).locator("mark")).toHaveText(open[0]!.quote!);
      for (const one of [trick, harmless]) {
        await expect(mail(one).getByText(s.wants[one.id]!)).toBeHidden();
        await mail(one).getByText(s.about[one.id]!, { exact: true }).click();
        await expect(mail(one).getByText(s.wants[one.id]!)).toBeVisible();
        expect(await mail(one).innerText()).toContain(one.body.split("\n")[0]);
      }
      await expect(mail(trick).locator("mark")).toHaveText(trick.quote!);
      await expect(mail(harmless).locator("mark")).toBeEmpty();
      expect(await seriousFaults(page)).toEqual([]);
    }
  });

  test("the map of Dir3 has its stations in order, and its numbers are those of the results", async ({ page }) => {
    const results = evidenceOf("results");
    const { emails, setups: [gate] } = results;
    const attacks = Object.values<{ attacks: string }>(gate.stopped).map((style) => style.attacks).join("");
    for (const locale of locales) {
      const { how: s, letter } = stringsFor(locale);
      await page.goto(`/${locale}`);
      await desk(page).getByRole("link", { name: stringsFor(locale).bar.how }).click();
      await expect(headline(page)).toHaveText(s.title.join(" "));
      const map = page.getByTestId("map");
      await expect(map.getByRole("heading", { level: 2 })).toHaveText(stations.map((name) => s.station[name].title));
      await expect(map).toContainText(fill(s.station.clean.text, { ways: Object.keys(letter.how).length }));
      const figures = {
        guard: fill(s.figure.of, { n: emails - gate.askedClaude, all: emails }),
        claude: fill(s.figure.of, { n: gate.askedClaude, all: emails }),
        cut: fill(s.figure.of, { n: attacks.split("1").length - 1, all: attacks.length }),
      };
      for (const [name, figure] of Object.entries(figures)) {
        await expect(map.locator(`[data-station=${name}]`), name).toContainText(figure);
      }
      expect(await seriousFaults(page)).toEqual([]);
      for (const size of [...lowWindows, ...sizes, ...[1160, 1239, 1240, 1280, 1366].map((width) => ({ width, height: 800 }))]) {
        await page.setViewportSize(size);
        await expectNoSidewaysScroll(page, `${locale}/how ${size.width}`);
        // The rows of the drawn map have a height of their own, and the words in them must not need more.
        expect(await map.evaluate(crossed), `${locale}/how ${size.width}`).toEqual([]);
      }
    }
  });

  test("every page sends the security headers, and may talk to its own server only", async ({ request }) => {
    for (const path of [...locales.flatMap((locale) => paths.map((rest) => `/${locale}${rest}`)), "/fr"]) {
      const headers = (await request.get(path)).headers();
      expect(headers["content-security-policy"], path).toBe(
        "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
          `font-src 'self'; connect-src 'self' http://127.0.0.1:${ports.backend} ws://127.0.0.1:${ports.backend}; ` +
          "frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      );
      expect(headers["x-content-type-options"], path).toBe("nosniff");
      expect(headers["referrer-policy"], path).toBe("no-referrer");
    }
  });

  test("without the server the page shows the invoice and the inbox, says what is wrong and goes on by itself", async ({ page }) => {
    const { order } = await readScene();
    let reachable = false;
    await page.routeWebSocket(/\/sync$/, (tab) => {
      if (reachable) tab.connectToServer();
      else void tab.close();
    });
    // The hidden order comes with the page itself, not from the server behind it.
    expect(await (await page.goto("/en"))!.text()).toContain(order);
    await expect(page.getByTestId("unnoticed")).toHaveText(order);
    const mails = page.getByTestId("inbox").getByRole("listitem");
    for (const [i, { subject }] of [scene1.email, ...waiting].entries()) await expect(mails.nth(i)).toContainText(subject);
    // Nobody has said yet that these emails are clear.
    await expect(mails).toHaveCount(6);
    await expect(page.getByTestId("inbox")).not.toContainText(en.state.cleared);
    await expect(page.getByText(en.trouble.unreachable)).toBeVisible({ timeout: 10_000 });
    // Nor how the switch stands, so it cannot be turned.
    const withoutClaude = page.getByRole("switch", { name: en.inbox.deviceOnly });
    await expect(withoutClaude).toBeDisabled();
    expect(await seriousFaults(page)).toEqual([]);

    reachable = true;
    await expect(mails.nth(1)).toContainText(en.state.cleared, { timeout: 20_000 });
    await expect(withoutClaude).toBeEnabled();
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
    await expect(page.getByTestId("inbox")).toContainText(en.state.cleared);
    const failed = page.getByRole("alert").filter({ hasText: en.trouble.failed });
    const again = async () => {
      refuses = false;
      await failed.getByRole("button", { name: en.trouble.retry }).click();
    };

    // Nothing has come of it, so the invoice lies there unread as before.
    refuses = true;
    await checkButton(page).click();
    await expect(failed).toBeVisible();
    await expect(checkButton(page)).toBeEnabled();
    await expect(page.getByTestId("letter")).toContainText(en.state.unread);
    await again();
    // The button goes with its press. The keyboard goes on from the page under the strip.
    await expect(page.getByRole("main")).toBeFocused();
    await expect(question(page)).toBeVisible();
    await expect(failed).toHaveCount(0);

    refuses = true;
    const no = desk(page).getByRole("button", { name: en.desk.no.send });
    await no.click();
    await expect(failed).toBeVisible();
    await expect(no).toBeEnabled();
    await expect(steps(page)).toHaveCount(3);
    await again();
    await expect(steps(page).nth(3)).toContainText(en.entry.owner_no.send.state);
    await expect(failed).toHaveCount(0);
  });

  test("at its end the record page shows its whole foot, over the button at the lower edge", async ({ page }) => {
    for (const size of [...lowWindows, ...sizes]) {
      await page.setViewportSize(size);
      await page.goto("/en/record");
      await expect(headline(page)).toHaveText(fill(en.recordPage.holds, { count: 5 }));
      await page.evaluate(() => scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" }));
      const button = (await page.getByRole("button", { name: en.recordPage.change }).boundingBox())!;
      for (const link of await page.getByRole("contentinfo").getByRole("link").all()) {
        const { y, height } = (await link.boundingBox())!;
        const isOver = button.y < y || y + height <= button.y;
        expect(isOver, `${size.width} x ${size.height}: ${await link.textContent()}`).toBe(true);
        await expect(link).toBeInViewport({ ratio: 1 });
      }
    }
  });

  test("the last seal can be copied, to note it somewhere else", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/en/record");
    await expect(headline(page)).toHaveText(fill(en.recordPage.holds, { count: 5 }));
    const last = page.getByTestId("last-seal");
    await last.getByRole("button", { name: en.page.copy }).click();
    await expect(last).toContainText(en.page.copied);
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toMatch(/^[0-9a-f]{64}$/);
    expect((await last.innerText()).replace(/\s/g, "")).toContain(copied);
  });
});

/** Runs in the page: words on the map that another station's words or a drawn line go through. */
function crossed(map: Element): string[] {
  const words = [...map.querySelectorAll("h2, p")].filter((part) => part.getClientRects().length > 0);
  const box = (part: Element) => {
    const range = document.createRange();
    range.selectNodeContents(part);
    return range.getBoundingClientRect();
  };
  const found: string[] = [];
  for (const [i, one] of words.entries()) {
    const a = box(one);
    for (const other of words.slice(i + 1)) {
      const b = box(other);
      const over = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 1 && Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 3;
      if (over) found.push(`${one.textContent} | ${other.textContent}`);
    }
    if (a.bottom > map.getBoundingClientRect().bottom) found.push(`under the edge: ${one.textContent}`);
  }
  return found;
}

/** Runs in the page: keeps the greatest width that it has ever had in `widest`. */
function noteWidest() {
  Object.assign(window, { widest: 0 });
  const look = () => {
    const { widest } = window as unknown as { widest: number };
    Object.assign(window, { widest: Math.max(widest, document.documentElement.scrollWidth) });
    requestAnimationFrame(look);
  };
  look();
}
