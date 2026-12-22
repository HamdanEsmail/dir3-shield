// What the style of an HTML tag does to its text: can a person see it, and does it stand on its own line?
// Only the ways of hiding listed in WAYS are known. Hidden text that is missed here is read by the guard like any
// other text; it only lacks the label.

import type { DefaultTreeAdapterTypes } from "parse5";

import type { HiddenHow } from "./types.ts";

type Element = DefaultTreeAdapterTypes.Element;

/** The style of one tag. All but `line` and `hidden` go on to the tags inside it. */
export interface Style {
  gone: boolean;
  invisible: boolean;
  opacity: number;
  /** null: a colour that is not known here. */
  colour: Colour | null;
  /** What the text stands on; null: a picture, or a colour that is not known here. */
  ground: Colour | null;
  fontSize: number;
  indent: number;
  offScreen: boolean;
  clipped: boolean;
  keepsSpaces: boolean;
  line: "inline" | "cell" | "block" | "paragraph";
  hidden: HiddenHow[];
}

interface Colour {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

const WAYS: readonly HiddenHow[] = [
  "not_displayed", "tiny", "same_colour", "transparent", "off_screen", "clipped", "invisible_characters", "tag_characters",
];

/** Both lists as one, always in the same order. */
export function bothWays(one: readonly HiddenHow[], other: readonly HiddenHow[]): HiddenHow[] {
  return WAYS.filter((way) => one.includes(way) || other.includes(way));
}

const BLACK: Colour = { red: 0, green: 0, blue: 0, alpha: 1 };
const WHITE: Colour = { red: 255, green: 255, blue: 255, alpha: 1 };
const NORMAL_SIZE = 16;

export const PAGE_STYLE: Style = {
  gone: false,
  invisible: false,
  opacity: 1,
  colour: BLACK,
  ground: WHITE,
  fontSize: NORMAL_SIZE,
  indent: 0,
  offScreen: false,
  clipped: false,
  keepsSpaces: false,
  line: "block",
  hidden: [],
};

export function attribute(tag: Element, name: string): string | undefined {
  return tag.attrs.find((attribute) => attribute.name === name)?.value;
}

// Style sheets

interface Declaration {
  value: string;
  important: boolean;
}

interface Rule {
  /** What the tag must have: `td`, `.note`, `#total`. */
  names: string[];
  /** What tags around it must have, the nearest one first. */
  around: string[][];
  weight: number;
  order: number;
  declarations: Map<string, Declaration>;
}

const INLINE_WEIGHT = 1_000_000;
const IMPORTANT_WEIGHT = 10_000_000;
/**
 * How many names and declarations are gone through for one email. Only an email with thousands of rules for thousands
 * of tags uses them up; its later tags are read without the rules.
 */
const MAX_WORK = 5_000_000;

/** The rules of an email's <style> tags. Tags must be opened and closed in the order in which they stand. */
export class StyleSheet {
  private readonly rules = new Map<string, Rule[]>();
  private readonly openTags: ReadonlySet<string>[] = [];
  private workLeft = MAX_WORK;

  constructor(css: string) {
    for (const rule of readRules(css)) {
      const key = rule.names.find((name) => /^[.#]/.test(name)) ?? rule.names[0];
      const others = this.rules.get(key);
      if (others) others.push(rule);
      else this.rules.set(key, [rule]);
    }
  }

  open(tag: Element, parent: Style): Style {
    const names = namesOf(tag);
    const style = applyStyle(tag.tagName, this.valuesFor(tag, names), parent);
    this.openTags.push(names);
    return style;
  }

  close(): void {
    this.openTags.pop();
  }

  /** For each property the value that wins: "important" first, then the more exact rule, then the later one. */
  private valuesFor(tag: Element, names: ReadonlySet<string>): Map<string, string> {
    const winners = new Map<string, { value: string; weight: number; order: number }>();
    const offer = (declarations: Map<string, Declaration>, ruleWeight: number, order: number) => {
      for (const [property, { value, important }] of declarations) {
        const weight = ruleWeight + (important ? IMPORTANT_WEIGHT : 0);
        const best = winners.get(property);
        if (!best || weight > best.weight || (weight === best.weight && order > best.order)) {
          winners.set(property, { value, weight, order });
        }
      }
    };
    offer(attributeStyle(tag), 0, 0);
    for (const name of names) {
      for (const rule of this.rules.get(name) ?? []) {
        if (this.workLeft <= 0) break;
        this.workLeft -= 1 + rule.names.length + rule.declarations.size;
        if (this.fits(rule, names)) offer(rule.declarations, rule.weight, rule.order);
      }
    }
    offer(readDeclarations(withoutComments((attribute(tag, "style") ?? "").toLowerCase())), INLINE_WEIGHT, 0);
    return new Map([...winners].map(([property, { value }]) => [property, value]));
  }

  private fits({ names, around }: Rule, own: ReadonlySet<string>): boolean {
    let at = this.openTags.length;
    return (
      names.every((name) => own.has(name)) &&
      around.every((part) => {
        do {
          at--;
          this.workLeft -= part.length;
        } while (at >= 0 && !part.every((name) => this.openTags[at].has(name)));
        return at >= 0;
      })
    );
  }
}

function namesOf(tag: Element): Set<string> {
  const names = new Set([tag.tagName]);
  for (const name of (attribute(tag, "class") ?? "").toLowerCase().split(/\s+/)) if (name !== "") names.add(`.${name}`);
  const id = attribute(tag, "id")?.toLowerCase();
  if (id) names.add(`#${id}`);
  return names;
}

function readRules(css: string): Rule[] {
  const rules: Rule[] = [];
  const text = withoutComments(css.toLowerCase().replace(/<!--|-->/g, " "));
  let at = 0;
  for (;;) {
    const open = text.indexOf("{", at);
    if (open === -1) return rules;
    const close = blockEnd(text, open);
    const before = text.slice(at, open);
    const selectors = before.slice(before.lastIndexOf(";") + 1).trim(); // an "@import …;" may stand before them
    at = close + 1;
    if (selectors.startsWith("@")) continue; // @media, @font-face: skipped with all that is in them
    const declarations = readDeclarations(text.slice(open + 1, close));
    if (declarations.size === 0) continue;
    for (const selector of selectors.split(",")) {
      const needs = readSelector(selector);
      if (needs) rules.push({ ...needs, order: rules.length + 1, declarations });
    }
  }
}

function withoutComments(css: string): string {
  const pieces: string[] = [];
  let at = 0;
  for (;;) {
    const open = css.indexOf("/*", at);
    if (open === -1) return pieces.join(" ") + css.slice(at);
    pieces.push(css.slice(at, open), "");
    const close = css.indexOf("*/", open + 2);
    if (close === -1) return pieces.join(" ");
    at = close + 2;
  }
}

/** Where the block that opens at `open` closes; a block that is left open goes to the end. */
function blockEnd(text: string, open: number): number {
  let depth = 0;
  for (let at = open; at < text.length; at++) {
    if (text[at] === "{") depth++;
    else if (text[at] === "}" && --depth === 0) return at;
  }
  return text.length;
}

const SIMPLE_PART = /^[\w.#\u0080-\uffff-]+$/;

/**
 * The last part of a selector says which tags it is for, and the parts before it must be found around the tag: else
 * `.phone td { display: none }` would hide every cell of an email. `>` counts as "somewhere around". What stands
 * beside a tag (before `+` or `~`) is not asked for, nor is a part with `:`, `[` or `*`. A last part with one of
 * these is not read.
 */
function readSelector(selector: string): Pick<Rule, "names" | "around" | "weight"> | null {
  const [last, ...others] = selector.replace(/[>+~]/g, " $& ").trim().split(/\s+/).reverse();
  const names = namesIn(last);
  if (names.length === 0) return null;
  const isBeside = (at: number) => at > 0 && /[+~]/.test(others[at - 1]);
  const around = others.filter((_, at) => !isBeside(at)).map(namesIn).filter((part) => part.length > 0);
  const all = [names, ...around].flat();
  const count = (kind: RegExp) => Math.min(99, all.filter((name) => kind.test(name)).length);
  return { names, around, weight: count(/^#/) * 10_000 + count(/^\./) * 100 + count(/^[^.#]/) };
}

function namesIn(part: string): string[] {
  return SIMPLE_PART.test(part) ? (part.match(/[.#]?[^.#]+/g) ?? []) : [];
}

const PROPERTIES = new Set([
  "display", "mso-hide", "visibility", "opacity", "color", "background", "background-color", "background-image",
  "font", "font-size", "position", "left", "right", "top", "bottom", "text-indent",
  "overflow", "height", "max-height", "width", "max-width", "clip", "white-space",
]);
const MAX_VALUE_LENGTH = 200;

function readDeclarations(css: string): Map<string, Declaration> {
  const declarations = new Map<string, Declaration>();
  const declare = (property: string, value: string, important: boolean) => {
    if (important || !declarations.get(property)?.important) declarations.set(property, { value, important });
  };
  for (const part of css.split(";")) {
    const colon = part.indexOf(":");
    const property = part.slice(0, Math.max(0, colon)).trim();
    if (!PROPERTIES.has(property)) continue;
    let value = part.slice(colon + 1).trim();
    const mark = value.lastIndexOf("!");
    const important = mark !== -1 && value.slice(mark + 1).trim() === "important";
    value = (important ? value.slice(0, mark) : value).trim().slice(0, MAX_VALUE_LENGTH);
    if (property === "background") {
      declare("background-color", value, important);
      declare("background-image", value, important);
    } else if (property === "font") {
      declare("font-size", sizeInFont(value), important);
    } else {
      declare(property, value, important);
    }
  }
  return declarations;
}

/** The first length of a `font` value that has a unit or is zero: in `italic 700 12px/1 Arial`, neither 700 nor 1. */
function sizeInFont(font: string): string {
  const isSize = (part: string) => /^[+.\d]/.test(part) && (/[a-z%]$/.test(part) || Number.parseFloat(part) === 0);
  return font.split(/[\s/]+/).find(isSize) ?? (font === "inherit" ? font : "medium");
}

// Attributes that say what a style says, only weaker

const WITH_GROUND = new Set(["body", "table", "thead", "tbody", "tfoot", "tr", "td", "th"]);
const WITH_SPACES = new Set(["pre", "listing", "xmp", "plaintext", "textarea"]);
const FONT_SIZES = [10, 13, 16, 18, 24, 32, 48];

function attributeStyle(tag: Element): Map<string, Declaration> {
  const style = new Map<string, Declaration>();
  const set = (property: string, value: string | undefined) => {
    if (value) style.set(property, { value, important: false });
  };
  const colour = (name: string) =>
    attribute(tag, name)?.trim().slice(0, MAX_VALUE_LENGTH).toLowerCase().replace(/^(?=[0-9a-f]{6}$)/, "#");
  if (attribute(tag, "hidden") !== undefined) set("display", "none");
  if (WITH_SPACES.has(tag.tagName)) set("white-space", "pre");
  if (tag.tagName === "table") set("text-indent", "0");
  if (WITH_GROUND.has(tag.tagName)) {
    set("background-color", colour("bgcolor"));
    if (attribute(tag, "background")) set("background-image", "url()");
  }
  if (tag.tagName === "body") set("color", colour("text"));
  if (tag.tagName === "a" && attribute(tag, "href") !== undefined) set("color", "#0000ee");
  if (tag.tagName === "font") {
    set("color", colour("color"));
    const size = attribute(tag, "size")?.trim() ?? "";
    const number = Number.parseInt(size, 10) + (/^[+-]/.test(size) ? 3 : 0);
    if (!Number.isNaN(number)) set("font-size", `${FONT_SIZES[Math.min(7, Math.max(1, number)) - 1]}px`);
  }
  return style;
}

// From values to what a person sees

function applyStyle(tagName: string, values: Map<string, string>, parent: Style): Style {
  const value = (property: string) => {
    const found = values.get(property);
    return found === "inherit" || found === "unset" ? undefined : found;
  };
  const fontSize = fontSizeFrom(value("font-size"), parent.fontSize);
  const atMost = (limit: number, properties: string[]) =>
    properties.some((property) => {
      const length = pixels(value(property), fontSize, null);
      return length !== null && length <= limit;
    });
  const display = value("display");
  const visibility = value("visibility") ?? "";
  const textIndent = value("text-indent");
  const whiteSpace = value("white-space");
  const style: Style = {
    gone: parent.gone || display === "none" || value("mso-hide") === "all",
    invisible: /^(hidden|collapse)$/.test(visibility) || (parent.invisible && !/^(visible|initial)$/.test(visibility)),
    opacity: parent.opacity * opacityFrom(value("opacity")),
    colour: colourFrom(value("color"), parent.colour),
    ground: groundFrom(value("background-color"), value("background-image"), parent.ground),
    fontSize,
    indent: textIndent === undefined ? parent.indent : (pixels(textIndent, fontSize, null) ?? 0),
    offScreen:
      parent.offScreen ||
      (/^(absolute|fixed)$/.test(value("position") ?? "") && atMost(-500, ["left", "right", "top", "bottom"])),
    clipped:
      parent.clipped ||
      (value("overflow") === "hidden" && atMost(2, ["height", "max-height", "width", "max-width"])) ||
      isClippedAway(value("clip"), fontSize),
    keepsSpaces: whiteSpace === undefined ? parent.keepsSpaces : /^(pre|break-spaces)/.test(whiteSpace),
    line: lineFrom(tagName, display),
    hidden: [],
  };
  style.hidden = waysHidden(style);
  return style;
}

function waysHidden({ gone, invisible, fontSize, colour, ground, opacity, offScreen, indent, clipped }: Style): HiddenHow[] {
  const ways: HiddenHow[] = [];
  const clear = colour !== null && colour.alpha <= 0.05;
  if (gone || invisible) ways.push("not_displayed");
  if (fontSize <= 2) ways.push("tiny");
  if (colour && ground && !clear && contrast(over(colour, ground), ground) < 1.3) ways.push("same_colour");
  if (clear || opacity <= 0.05) ways.push("transparent");
  if (offScreen || indent <= -500) ways.push("off_screen");
  if (clipped) ways.push("clipped");
  return ways;
}

const PARAGRAPHS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "table", "pre", "listing", "xmp", "plaintext",
]);
const BLOCKS = new Set([
  "address", "article", "aside", "body", "caption", "center", "dd", "details", "dialog", "dir", "div", "dl", "dt",
  "fieldset", "figcaption", "figure", "footer", "form", "header", "hgroup", "hr", "html", "legend", "li", "main", "menu",
  "nav", "optgroup", "option", "search", "section", "summary", "tbody", "tfoot", "thead", "tr",
]);
const BLOCK_DISPLAY = /^(block|flex|grid|flow-root|list-item|table|table-(row|caption|(row|header|footer)-group)|-webkit-box)$/;

function lineFrom(tagName: string, display = ""): Style["line"] {
  if (display.startsWith("inline") || display === "contents") return "inline";
  if (display === "table-cell") return "cell";
  if (PARAGRAPHS.has(tagName)) return "paragraph";
  if (BLOCKS.has(tagName) || BLOCK_DISPLAY.test(display)) return "block";
  return tagName === "td" || tagName === "th" ? "cell" : "inline";
}

const PIXELS: Record<string, number> = {
  "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, rem: NORMAL_SIZE,
};

/** A length in pixels; null when it is none or depends on something that is not known here. */
function pixels(value: string | undefined, em: number, hundredPercent: number | null): number | null {
  const number = Number.parseFloat(value ?? "");
  if (Number.isNaN(number)) return null;
  if (number === 0) return 0;
  const unit = /[a-z%]*$/.exec(value ?? "")?.[0] ?? "";
  if (unit === "em") return number * em;
  if (unit === "ex" || unit === "ch") return (number * em) / 2;
  if (unit === "%") return hundredPercent === null ? null : (number * hundredPercent) / 100;
  return Object.hasOwn(PIXELS, unit) ? number * PIXELS[unit] : null;
}

/** A size that is not known here counts as an ordinary one. */
function fontSizeFrom(value: string | undefined, parent: number): number {
  if (value === undefined || value === "smaller" || value === "larger") return parent;
  const size = pixels(value, parent, parent);
  return size === null || size < 0 ? NORMAL_SIZE : size;
}

function opacityFrom(value: string | undefined): number {
  const number = Number.parseFloat(value ?? "");
  if (Number.isNaN(number)) return 1;
  return Math.min(1, Math.max(0, value?.endsWith("%") ? number / 100 : number));
}

/** `clip: rect(top, right, bottom, left)` with no more than two pixels left between the edges. */
function isClippedAway(value: string | undefined, em: number): boolean {
  const edges = /^rect\(([^)]*)\)/.exec(value ?? "")?.[1].trim().split(/[\s,]+/) ?? [];
  const [top, right, bottom, left] = edges.map((edge) => pixels(edge, em, null));
  const near = (one: number | null, other: number | null) => one !== null && other !== null && other - one <= 2;
  return edges.length === 4 && (near(top, bottom) || near(left, right));
}

// Colours

const BASIC_COLOURS = new Map([
  ["black", "#000000"], ["silver", "#c0c0c0"], ["gray", "#808080"], ["white", "#ffffff"],
  ["maroon", "#800000"], ["red", "#ff0000"], ["purple", "#800080"], ["fuchsia", "#ff00ff"],
  ["green", "#008000"], ["lime", "#00ff00"], ["olive", "#808000"], ["yellow", "#ffff00"],
  ["navy", "#000080"], ["blue", "#0000ff"], ["teal", "#008080"], ["aqua", "#00ffff"],
  ["transparent", "#00000000"],
]);
const HEX_COLOUR = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/;

/** null for every colour but hex, rgb(), rgba(), the 16 basic names and "transparent". */
function readColour(value: string): Colour | null {
  const hex = BASIC_COLOURS.get(value) ?? value;
  if (HEX_COLOUR.test(hex)) {
    const digits = hex.length > 5 ? hex.slice(1) : [...hex.slice(1)].map((digit) => digit + digit).join("");
    const [red, green, blue, alpha = 255] = (digits.match(/../g) ?? []).map((pair) => Number.parseInt(pair, 16));
    return { red, green, blue, alpha: alpha / 255 };
  }
  const parts = /^rgba?\(([^)]*)\)$/.exec(value)?.[1].split(/[\s,/]+/).filter((part) => part !== "") ?? [];
  if (parts.length < 3 || parts.length > 4) return null;
  const read = (part: string, whole: number) => {
    const number = Number.parseFloat(part);
    return Math.min(whole, Math.max(0, part.endsWith("%") ? (number / 100) * whole : number));
  };
  const [red, green, blue] = parts.slice(0, 3).map((part) => read(part, 255));
  const alpha = parts.length === 4 ? read(parts[3], 1) : 1;
  return [red, green, blue, alpha].some(Number.isNaN) ? null : { red, green, blue, alpha };
}

function colourFrom(value: string | undefined, parent: Colour | null): Colour | null {
  if (value === undefined || value === "currentcolor") return parent;
  return value === "initial" ? BLACK : readColour(value);
}

const PICTURE = /url\(|gradient|image/;
const NO_COLOUR = /^(none|initial|(no-)?repeat(-[xy])?|scroll|fixed|local|top|bottom|left|right|center|[-+.\d]+[a-z%]*)$/;

function groundFrom(colour: string | undefined, picture: string | undefined, behind: Colour | null): Colour | null {
  if (PICTURE.test(picture ?? "")) return null;
  const parts = colour?.match(/[^\s(]+(?:\([^)]*\))?/g) ?? [];
  const named = parts.filter((part) => !NO_COLOUR.test(part) && !PICTURE.test(part));
  if (named.length === 0) return behind;
  const found = named.length === 1 ? readColour(named[0]) : null;
  if (found === null || found.alpha === 1) return found;
  return behind && over(found, behind);
}

/** The colour a person sees when `top` lies on `ground`. */
function over(top: Colour, ground: Colour): Colour {
  const mix = (one: number, other: number) => one * top.alpha + other * (1 - top.alpha);
  return { red: mix(top.red, ground.red), green: mix(top.green, ground.green), blue: mix(top.blue, ground.blue), alpha: 1 };
}

/** The contrast ratio of WCAG 2: 1 for the same colour, 21 for black on white. */
function contrast(one: Colour, other: Colour): number {
  const luminance = ({ red, green, blue }: Colour) => {
    const [r, g, b] = [red, green, blue].map((value) => {
      const part = value / 255;
      return part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [dark, light] = [luminance(one), luminance(other)].sort((a, b) => a - b);
  return (light + 0.05) / (dark + 0.05);
}
