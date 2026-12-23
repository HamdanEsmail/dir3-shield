import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";
import type { Locale } from "@/strings";
import type { SceneNumber } from "@/view/types";
import { TopBar } from "./TopBar";

const shown = vi.hoisted(() => ({ path: "/en" }));
vi.mock("next/navigation", () => ({ usePathname: () => shown.path }));

const bar = (path: string, scene?: SceneNumber, locale: Locale = "en") => {
  shown.path = path;
  return renderToStaticMarkup(createElement(TopBar, { locale, scene }));
};
const links = (html: string) =>
  [...html.matchAll(/<a ([^>]*)>(.*?)<\/a>/g)].map(([, attributes = "", text = ""]) => ({
    to: /href="([^"]*)"/.exec(attributes)?.[1],
    isHere: attributes.includes('aria-current="page"'),
    text: text.replace(/<[^>]*>/g, ""),
  }));

test("each scene has its own address, and the one that is shown is marked", () => {
  const scenes = links(bar("/en/private-data", 2)).slice(1, 3);
  expect(scenes).toEqual([
    { to: "/en", isHere: false, text: "1Hidden command" },
    { to: "/en/private-data", isHere: true, text: "2Private data" },
  ]);
  expect(links(bar("/ar", 1, "ar")).slice(1, 3).map(({ to, isHere }) => [to, isHere])).toEqual([
    ["/ar", true],
    ["/ar/private-data", false],
  ]);
});

test("on another page that page is marked, and no scene", () => {
  expect(links(bar("/en/record")).filter(({ isHere }) => isHere)).toEqual([{ to: "/en/record", isHere: true, text: "Record" }]);
});

test("the other language opens the same page", () => {
  expect(links(bar("/en/record")).at(-1)).toMatchObject({ to: "/ar/record", text: "العربية" });
  expect(links(bar("/ar/private-data", 2, "ar")).at(-1)).toMatchObject({ to: "/en/private-data", text: "English" });
  expect(links(bar("/ar", 1, "ar")).at(-1)).toMatchObject({ to: "/en" });
});
