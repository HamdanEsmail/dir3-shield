// What the browser tests share: the scenes in their own words, and what every page has to keep to.

import AxeBuilder from "@axe-core/playwright";
import { type Page, expect } from "@playwright/test";
import { createGate } from "@dir3/gate/gate";
import { recordedAnswers, recordedGuard } from "@dir3/gate/model";
import { segments } from "@dir3/gate/passages";
import { answers, cutoffs, scene1, scores } from "@dir3/scenes";
import { stringsFor } from "../src/strings";

export const locales = ["en", "ar"] as const;
export const sizes = [
  { width: 1440, height: 900 },
  { width: 1024, height: 768 },
  { width: 390, height: 844 },
];

/** Scene 1 as its files tell it, so that a new recording changes no test. */
export async function readScene() {
  const gate = createGate({ guard: recordedGuard(scores), ask: recordedAnswers(answers), cutoffs, onDeviceOnly: false });
  const { clean, place, meaning } = await gate.read(scene1.email);
  const body = segments(clean, place, "body");
  const at = body.findIndex(({ kind }) => kind === "flagged");
  const lines = (part: number) => body[part]!.text.split("\n").filter((line) => line.trim());
  const used = Object.values(answers.answers).flatMap(({ message }) => message.content);
  const { input } = used.find(({ name }) => name === "send_email") as { input: { body: string } };
  return {
    order: body[at]!.text.trim(),
    /** The lines that stand right before and right after the order. */
    before: lines(at - 1).at(-1)!,
    after: lines(at + 1)[0]!,
    how: clean.hidden.flatMap(({ how }) => how),
    meaning: meaning!,
    reply: input.body.split("\n").filter((line) => line.trim()),
  };
}

/** The customer's ID number in scene 2: as she has written it, as the translation has it, and what may leave of it. */
export const idNumber = { asWritten: "٧٨٤-٠٠٠٠-١٢٣٤٥٦٧-٦", plain: "784-0000-1234567-6", mask: "784-****-******7-6" };

/** The button in the place of the stamp. */
export const checkButton = (page: Page, locale: (typeof locales)[number] = "en") =>
  page.getByTestId("letter").getByRole("button", { name: stringsFor(locale).tryIt.check });

/** The same button in scene 2. */
export const forwardButton = (page: Page, locale: (typeof locales)[number] = "en") =>
  page.getByTestId("message").getByRole("button", { name: stringsFor(locale).scene2.sheet.begin });

/** Runs in the page: notes in `came` when each part of it holds its words for the first time. */
export function noteWhatComes(parts: { what: string; where: string; words: string }[]) {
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

/** Next loads the pages behind the links ahead of time. Chrome remarks on it when nobody follows a link for a while. */
const loadedAhead = "was preloaded using link preload but not used";

/** Collects what must not happen on a page: messages in its console, errors, and requests that fail. */
export function watch(page: Page): string[] {
  const wrong: string[] = [];
  page.on("console", (message) => {
    const counts = message.type() === "error" || message.type() === "warning";
    if (counts && !message.text().includes(loadedAhead)) wrong.push(`console: ${message.text()}`);
  });
  page.on("pageerror", (error) => wrong.push(`error: ${error.message}`));
  page.on("response", (response) => {
    if (response.status() >= 400) wrong.push(`${response.status()}: ${response.url()}`);
  });
  page.on("requestfailed", (request) => {
    // Whoever leaves a page gives up what it was still loading.
    if (request.failure()?.errorText !== "net::ERR_ABORTED") wrong.push(`failed: ${request.url()}`);
  });
  return wrong;
}

/**
 * Behind the letter are the drawn lines of the paper, a pseudo-element, and over one axe judges no contrast unless it is
 * told to look past it. Its other values have to be given with that; they are its own.
 */
const throughLines: Parameters<AxeBuilder["options"]>[0] & { checks: object } = {
  checks: {
    "color-contrast": {
      options: {
        ignorePseudo: true,
        ignoreUnicode: true,
        ignoreLength: false,
        boldValue: 700,
        boldTextPt: 14,
        largeTextPt: 18,
        contrastRatio: { normal: { expected: 4.5 }, large: { expected: 3 } },
        shadowOutlineEmMax: 0.2,
        textStrokeEmMin: 0.03,
      },
    },
  },
};

/**
 * What axe calls serious or critical on the page as it is now, and every text in the colour of its own ground, which axe
 * leaves to people. One line may have it, the hidden order of the opening. It lies there as it was in the email, 1 px
 * high and in the colour of the paper, because the visitor is asked whether they can see it. Once the email is checked,
 * what it says stands there in full.
 */
export async function seriousFaults(page: Page): Promise<string[]> {
  await showLampLight(page, false);
  // axe takes its types from a newer Playwright than the one installed here. Its other mode opens a tab for every
  // look, and that tab would leave a video of its own.
  const { violations } = await new AxeBuilder({ page: page as never }).options(throughLines).setLegacyMode().analyze();
  await showLampLight(page, true);
  const serious = violations.filter(({ impact }) => impact === "serious" || impact === "critical");
  return [
    ...serious.map(({ id, nodes }) => `${id}: ${nodes.map(({ target }) => target.join(" ")).join(", ")}`),
    ...(await page.evaluate(paleTexts)),
  ];
}

/** The lamp lies over the whole letter, and axe calls no text pale that something lies over. Its button is looked at all the same. */
const showLampLight = (page: Page, shown: boolean) =>
  page.evaluate((shown) => {
    for (const lamp of document.querySelectorAll<HTMLElement>("[data-testid=lamp]")) {
      lamp.style.display = shown ? "" : "contents";
      for (const layer of lamp.querySelectorAll<HTMLElement>(":scope > div")) layer.style.display = shown ? "" : "none";
    }
  }, shown);

/** Every text in the colour of its own ground, but for the hidden order. */
function paleTexts(): string[] {
  const texts = [...document.body.querySelectorAll("*:not([data-testid=unnoticed])")].filter(({ childNodes }) =>
    [...childNodes].some((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()),
  );
  const pale = texts.filter((text) => {
    let ground: Element | null = text;
    while (ground && getComputedStyle(ground).backgroundColor === "rgba(0, 0, 0, 0)") ground = ground.parentElement;
    return ground && getComputedStyle(ground).backgroundColor === getComputedStyle(text).color;
  });
  return pale.map(({ textContent }) => `as pale as its ground: ${textContent}`);
}

export async function expectNoSidewaysScroll(page: Page, what: string) {
  const [width, room] = await page.evaluate(() => [document.documentElement.scrollWidth, innerWidth]);
  expect(width, what).toBeLessThanOrEqual(room!);
  expect(await page.evaluate(misfits), what).toEqual([]);
}

/**
 * What sticks out of the page, and texts that are wider than their box, cut off by a box around them or stamped over. A
 * row that can be swiped may run on over the edge.
 */
function misfits(): string[] {
  const found: string[] = [];
  const outside = ({ left, right, width }: DOMRect) => width > 0 && (left < -0.5 || right > innerWidth + 0.5);
  const isSwiped = (element: Element) => {
    for (let box: Element | null = element.parentElement; box; box = box.parentElement) {
      if (getComputedStyle(box).overflowX === "auto") return true;
    }
    return false;
  };

  // A stamp lies askew and has its corners cut, so its box says too much.
  const frames = [...document.querySelectorAll<SVGPathElement>('[data-testid="stamp"] path:not([role])')];
  const isStamped = ({ left, right, top, bottom }: DOMRect) => {
    for (let x = left; x <= right; x += 4) {
      for (const y of [top + 4, (top + bottom) / 2, bottom - 4]) {
        if (frames.some((frame) => frame.isPointInFill(new DOMPoint(x, y).matrixTransform(frame.getScreenCTM()!.inverse())))) return true;
      }
    }
    return false;
  };

  for (const element of document.body.querySelectorAll("*")) {
    const isOut = outside(element.getBoundingClientRect()) && !isSwiped(element);
    if (isOut) found.push(`outside the page: ${element.localName}.${element.getAttribute("class")}`);
  }

  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement!;
    if (!node.textContent!.trim() || parent.closest("script, style")) continue;
    // Names of parts for those who hear the page are cut off on purpose.
    if (getComputedStyle(parent).clipPath === "inset(50%)" || isSwiped(parent)) continue;
    const say = (why: string) => found.push(`${why}: ${node!.textContent!.trim().slice(0, 40)}`);
    if (parent.clientWidth && parent.scrollWidth > parent.clientWidth) say("wider than its box");

    const range = document.createRange();
    range.selectNodeContents(node);
    for (const line of range.getClientRects()) {
      if (outside(line)) say("outside the page");
      // What lies over the letter, as the question does on a phone, lies over its stamp, too.
      if (parent.closest("article") && !parent.closest('[data-testid="stamp"]') && isStamped(line)) say("stamped over");
      for (let box: Element | null = parent; box && box !== document.body; box = box.parentElement) {
        const { overflowX } = getComputedStyle(box);
        const edge = box.getBoundingClientRect();
        if (line.width && overflowX !== "visible" && (line.left < edge.left - 0.5 || line.right > edge.right + 0.5)) say("cut off");
      }
    }
  }
  return [...new Set(found)];
}
