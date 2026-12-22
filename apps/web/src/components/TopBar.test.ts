import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import type { Locale } from "@/strings";
import type { SceneNumber } from "@/view/types";
import { TopBar } from "./TopBar";

vi.mock("next/navigation", () => ({ usePathname: () => "/en/record" }));

const bar = (scenes: number[], more: { scene?: SceneNumber; starting?: boolean; locale?: Locale } = {}) =>
  renderToStaticMarkup(
    createElement(TopBar, { locale: "en", scene: null, onPlay() {}, ...more, scenes: scenes as SceneNumber[] }),
  );
const tabs = (html: string) => html.split("<button").slice(1);

test("with one scene there is nothing to choose, so there are no tabs", () => {
  expect(tabs(bar([1]))).toHaveLength(0);
  expect(bar([1])).not.toContain("Coming");
});

test("two scenes that can be played are two tabs, and the one on the desk is marked", () => {
  const html = tabs(bar([1, 2], { scene: 1 }));
  expect(html).toHaveLength(2);
  expect(html.map((tab) => tab.includes("data-on"))).toEqual([true, false]);
  expect(html[0]).toContain("Hidden order");
  expect(html[1]).toContain("Private data");
});

test("a press shows at once that the scene is starting, to those who hear the page, too", () => {
  expect(bar([1, 2])).not.toContain("The scene is starting");
  const html = bar([1, 2], { starting: true });
  expect(html).toMatch(/role="status">The scene is starting</);
  expect(tabs(html).every((tab) => tab.includes('aria-disabled="true"'))).toBe(true);
});

test("the other language opens the same page", () => {
  expect(bar([1])).toContain('href="/ar/record"');
  expect(bar([1], { locale: "ar" })).toContain('href="/en/record"');
});
