import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { cssVariables, look } from "./look";

const src = join(import.meta.dirname, "..");
const paper = join(src, "../public/paper");

const read = (folder: string, ending: RegExp) =>
  readdirSync(folder, { recursive: true, encoding: "utf8" })
    .filter((name) => ending.test(name))
    .map((name) => ({ name, text: readFileSync(join(folder, name), "utf8") }));

const colour = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch)a?\(/i;
const fontName = /reem.?kufi|plex|markazi/i;

test("no colour, font name, radius or stamp path outside look.ts", () => {
  const files = [...read(join(src, "components"), /\.(tsx|css)$/), ...read(join(src, "app"), /\.css$/)];
  expect(files.length).toBeGreaterThanOrEqual(18);

  for (const { name, text } of files) {
    expect(text, name).not.toMatch(colour);
    expect(text, name).not.toMatch(fontName);
    expect(text, name).not.toMatch(/border(-\w+)*-radius:(?!\s*(var\(--radius-|50%))/);
    for (const { path } of [...Object.values(look.stamp), look.word]) expect(text, name).not.toContain(path);
  }
});

test("the paper files hold lines only; their colours come from look.ts", () => {
  const files = read(paper, /\.svg$/);
  expect(files.map((file) => file.name).sort()).toEqual(["band.svg", "ground.svg"]);
  for (const { name, text } of files) expect(text, name).not.toMatch(colour);
});

test("every value of the look reaches the page as a variable", () => {
  for (const locale of ["en", "ar"] as const) {
    const variables = cssVariables(look, locale);
    for (const [name, value] of Object.entries(look.colour)) expect(variables).toHaveProperty([`--${cssName(name)}`], value);
    for (const [name, value] of Object.entries(look.font)) expect(variables).toHaveProperty([`--font-${name}`], value);
    for (const [name, ms] of Object.entries(look.motion)) expect(variables).toHaveProperty([`--motion-${name}`], `${ms}ms`);
    const { font, gap, less } = look.heading[locale];
    expect(variables).toMatchObject({ "--font-heading": font, "--heading-gap": gap, "--heading-less": less });
    for (const value of Object.values(variables)) expect(value).not.toBe("");
  }
});

test("Reem Kufi writes the stamps and the English headings, and no other Arabic", () => {
  expect(look.heading.en.font).toBe(look.font.stamp);
  expect(look.heading.ar.font).toBe(look.font.interface);
});

const cssName = (name: string) => name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);

test("look A has the values of the reference pictures", () => {
  expect(look.colour).toEqual({
    desk: "#D8E1E2",
    paper: "#FCFDFD",
    ink: "#17274B",
    soft: "#465472",
    line: "#C3CED4",
    stop: "#C4122F",
    stopTint: "#FBE9EA",
    second: "#3E7C86",
    lamp: "#6C5CE0",
    lampRim: "#4B3DB0",
  });
  expect(look.stamp.stopped).toEqual({ box: [300, 190], path: "M44 6H256L294 44V146L256 184H44L6 146V44Z" });
});
