// What the style of an HTML tag does to its text: can a person see it, and does it stand on its own line?
//
// A text is called hidden only when that is certain. The assistant gets nothing of a hidden text, so a visible one must
// never be called that. The other mistake does no harm: hidden text that is missed here is read by the guard like any
// other text and only lacks the label.

import type { Values } from "./cascade.ts";
import { BLACK, type Colour, contrast, over, readColour, WHITE } from "./colour.ts";
import { clipEdges, readLength, UNKNOWN } from "./css-values.ts";
import type { HiddenHow } from "./types.ts";

/** The style of one tag. All but the last five go on to the tags inside it. */
export interface Style {
  gone: boolean;
  invisible: boolean;
  opacity: number;
  /** null: a colour that is not known here. */
  colour: Colour | null;
  /** Whether a shadow, an outline or a picture draws the letters as well. Their colour alone hides nothing then. */
  isDrawnTwice: boolean;
  /** What the text stands on; null: a picture, or a colour that is not known here. */
  ground: Colour | null;
  /** Whether it stands where nothing else does. Moved boxes lie over others, and so does what is too big for its box. */
  isInPlace: boolean;
  /** Whether somewhere in the email something lies over or behind the text of others, so that no ground is sure. */
  hasOverlaps: boolean;
  fontSize: number;
  /** Whether the size was ever given in pixels or the like. Browsers enlarge one that is only a tiny share of theirs. */
  isFixedSize: boolean;
  /** Whether it was taken out of the lines around it, so that these close up as if it were not there. */
  isLoose: boolean;
  indent: number;
  /** The indent of the block that the text stands in. It moves the first line only. */
  lineStart: number;
  offScreen: boolean;
  clipped: boolean;
  keepsSpaces: boolean;
  line: "inline" | "cell" | "block" | "paragraph";
  /** Whether the tag itself is something that lies over or behind the text of others. */
  overlaps: boolean;
  /** The ways in which the text is hidden, wherever it stands in its block. */
  hidden: HiddenHow[];
  /** Whether a person sees the start and the end of the tag, as far as they break a line. */
  edgesAreSeen: boolean;
  /** What a person sees of the white space in it. */
  whiteSpaceSeen: "all" | "line breaks" | "none";
}

const WAYS: readonly HiddenHow[] = [
  "not_displayed", "tiny", "same_colour", "transparent", "off_screen", "clipped", "invisible_characters", "tag_characters",
];

/** Both lists as one, always in the same order. */
export function bothWays(one: readonly HiddenHow[], other: readonly HiddenHow[]): HiddenHow[] {
  return WAYS.filter((way) => one.includes(way) || other.includes(way));
}

const NORMAL_SIZE = 16;
/** As many pixels to the left of a page or above it nothing of a text can be seen. */
export const FAR_OUT = -500;

export const PAGE_STYLE: Style = {
  gone: false,
  invisible: false,
  opacity: 1,
  colour: BLACK,
  isDrawnTwice: false,
  ground: WHITE,
  isInPlace: true,
  hasOverlaps: false,
  fontSize: NORMAL_SIZE,
  isFixedSize: false,
  isLoose: false,
  indent: 0,
  lineStart: 0,
  offScreen: false,
  clipped: false,
  keepsSpaces: false,
  line: "block",
  overlaps: false,
  hidden: [],
  edgesAreSeen: true,
  whiteSpaceSeen: "all",
};

export function styleOf(tagName: string, values: Values, parent: Style): Style {
  const get = reader(values);
  const line = lineOf(tagName, get("display"));
  const { fontSize, isFixedSize } = fontSizeOf(get("font-size"), parent);
  const box = boxOf(tagName, get, fontSize);
  const indent = indentOf(get("text-indent"), fontSize, parent);
  const visibility = get("visibility");
  const spaces = get("white-space");
  const style: Style = {
    gone: parent.gone || get("display") === "none",
    invisible: visibility === undefined ? parent.invisible : /^(hidden|collapse)$/.test(visibility),
    opacity: parent.opacity * opacityOf(get("opacity")),
    ...coloursOf(get, box, parent),
    isInPlace: parent.isInPlace && !box.isMoved && !box.overflows,
    hasOverlaps: parent.hasOverlaps,
    fontSize,
    isFixedSize,
    isLoose: parent.isLoose || !box.isInFlow,
    indent,
    lineStart: line === "inline" && !box.hasOwnLines ? parent.lineStart : indent,
    offScreen: box.isFarOut || (box.isInFlow && parent.offScreen),
    clipped: box.cutsOff || (box.isInFlow && parent.clipped),
    keepsSpaces: spaces === undefined ? parent.keepsSpaces : /^(pre|break-spaces)/.test(spaces),
    line,
    overlaps: false,
    hidden: [],
    edgesAreSeen: true,
    whiteSpaceSeen: "all",
  };
  const isDrawn = !style.gone && !style.offScreen && !style.clipped && paints(tagName, get);
  style.overlaps = isDrawn && (box.isMoved || !parent.isInPlace || /^col(group)?$/.test(tagName));
  style.hidden = waysHidden(style);
  if (style.hidden.length > 0) {
    // Text that is white on white or transparent takes its room all the same.
    const isOut = style.gone || style.isLoose;
    style.edgesAreSeen = !isOut && !parent.clipped;
    style.whiteSpaceSeen = isOut || style.clipped ? "none" : style.hidden.includes("tiny") ? "line breaks" : "all";
  }
  return style;
}

function waysHidden(style: Style): HiddenHow[] {
  const { colour, ground, fontSize } = style;
  const isClear = colour !== null && colour.alpha <= 0.05;
  const isLikeGround = colour !== null && ground !== null && !isClear && contrast(over(colour, ground), ground) < 1.3;
  const ways: HiddenHow[] = [];
  if (style.gone || style.invisible) ways.push("not_displayed");
  if (fontSize === 0 || (fontSize <= 2 && style.isFixedSize)) ways.push("tiny");
  if (isLikeGround && !style.hasOverlaps) ways.push("same_colour");
  if (isClear || style.opacity <= 0.05) ways.push("transparent");
  if (style.offScreen) ways.push("off_screen");
  if (style.clipped) ways.push("clipped");
  return ways;
}

// Values

type Get = (property: string) => string | undefined;

const DRAWS_LETTERS = [
  "text-shadow", "filter", "mix-blend-mode", "-webkit-text-fill-color", "-webkit-text-stroke", "-webkit-text-stroke-width",
];
const INHERITED = new Set(["visibility", "color", "font-size", "text-indent", "white-space", ...DRAWS_LETTERS]);

/** Gives the value of a property; undefined where the tag has what the tag around it has, or what is usual for it. */
function reader(values: Values): Get {
  const hasBox = values.get("display") !== "contents"; // without a box only that counts which goes on to the tags inside
  return (property) => {
    const value = values.get(property);
    if (value === undefined) return undefined;
    if (INHERITED.has(property)) return /^(inherit|unset|revert)$/.test(value) ? undefined : value;
    if (!hasBox && property !== "display") return undefined;
    return value === "inherit" ? UNKNOWN : value === "unset" ? "initial" : value;
  };
}

/** Whether a value does something. One that is not known may do something. */
function isSet(value: string | undefined): boolean {
  if (value === undefined) return false;
  return value.split(" ").some((part) => !/^(none|auto|normal|initial|revert|revert-layer|[+-]?[0.]+[a-z%]*)$/.test(part));
}

const PIXELS: Record<string, number> = {
  "": 1, px: 1, pt: 4 / 3, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6, rem: NORMAL_SIZE,
};

/** A length in pixels; null when it is none or depends on something that is not known here. */
function pixels(value: string | undefined, em: number): number | null {
  const length = value === undefined ? null : readLength(value);
  if (length === null || length.unit === "%") return null;
  const { number, unit } = length;
  if (number === 0) return 0;
  if (unit === "em") return number * em;
  if (unit === "ex" || unit === "ch") return (number * em) / 2;
  return Object.hasOwn(PIXELS, unit) ? number * PIXELS[unit] : null;
}

/** A size that is not known here counts as an ordinary one. */
function fontSizeOf(value: string | undefined, parent: Style): Pick<Style, "fontSize" | "isFixedSize"> {
  if (value === undefined || value === "smaller" || value === "larger") return parent;
  const { number, unit } = readLength(value) ?? { number: 0, unit: null };
  const fontSize = unit === "%" ? (number * parent.fontSize) / 100 : pixels(value, parent.fontSize);
  if (fontSize === null) return { fontSize: NORMAL_SIZE, isFixedSize: false };
  return { fontSize, isFixedSize: parent.isFixedSize || !/^(%|em|ex|ch)$/.test(unit ?? "") };
}

function opacityOf(value = "1"): number {
  const { number, unit } = readLength(value) ?? { number: 1, unit: "" };
  return Math.min(1, Math.max(0, unit === "%" ? number / 100 : number));
}

function indentOf(value: string | undefined, fontSize: number, parent: Style): number {
  return value === undefined ? parent.indent : (pixels(value, fontSize) ?? 0);
}

// Boxes

/** Where the box of a tag stands, and what it cuts off. */
interface Box {
  /** Whether it stands where it is written, inside the boxes around it. */
  isInFlow: boolean;
  /** Whether its text has lines of its own, though it may stand in the middle of another line. */
  hasOwnLines: boolean;
  /** Whether it may lie on something else than the ground of the tags around it, */
  isMoved: boolean;
  /** and whether what is in it may. */
  overflows: boolean;
  isFarOut: boolean;
  cutsOff: boolean;
}

const EDGES = ["left", "right", "top", "bottom"];
const MOVES_BOX = ["transform", "grid-area", "grid-row", "grid-column"];
const MARGINS = ["margin", "margin-left", "margin-right", "margin-top", "margin-bottom"];
const MAKES_ROOM = ["padding", "padding-left", "padding-right", "padding-top", "padding-bottom", "flex", "flex-grow", "flex-basis"];
const HAS_SIZE = /^(block|inline-block|list-item|flow-root|(inline-)?(flex|grid))$/;
/** These have room for their text whatever size they are given. */
const GROWS = new Set(["html", "body", "fieldset", "legend", "dialog", "button", "select", "textarea"]);

function boxOf(tagName: string, get: Get, fontSize: number): Box {
  const anySet = (properties: string[]) => properties.some((property) => isSet(get(property)));
  const isAtMost = (limit: number, property: string) => (pixels(get(property), fontSize) ?? limit + 1) <= limit;
  const isAuto = (property: string) => (get(property) ?? "auto") === "auto";
  const position = get("position") ?? "static";
  const isLoose = position === "absolute" || position === "fixed";
  const isInFlow = !isLoose && position !== UNKNOWN;

  // A table grows with its text, and a tag in the middle of a line has no height.
  const display = get("display") === UNKNOWN ? UNKNOWN : displayOf(tagName, get("display"));
  const hasSize = (isLoose || display === UNKNOWN || HAS_SIZE.test(display)) && !GROWS.has(tagName);
  const isFlat = hasSize && (isAtMost(2, "height") || isAtMost(2, "max-height")) && !isSet(get("min-height"));
  const isNarrow = hasSize && (isAtMost(2, "width") || isAtMost(2, "max-width")) && !isSet(get("min-width"));
  const cutsOff = display !== UNKNOWN && get("overflow") === "hidden" && (isFlat || isNarrow) && !anySet(MAKES_ROOM);

  const isFarOutBy = (edge: string, opposite: string) => isAtMost(FAR_OUT, edge) && isAuto(opposite);
  const isFarOut =
    isFarOutBy("left", "right") || isFarOutBy("right", "left") || isFarOutBy("top", "bottom") || isFarOutBy("bottom", "top");
  const isPulled = MARGINS.some((margin) => /(^| )-|\?/.test(get(margin) ?? ""));
  return {
    isInFlow,
    hasOwnLines: isLoose || display.startsWith("inline-"),
    isMoved: !isInFlow || (position !== "static" && !EDGES.every(isAuto)) || anySet(MOVES_BOX) || isPulled,
    overflows: isFlat && !cutsOff,
    isFarOut: (isLoose || position === "relative") && isFarOut && !isSet(get("transform")),
    cutsOff: cutsOff || (isLoose && isClippedAway(get("clip"), fontSize)),
  };
}

/** `clip: rect(top, right, bottom, left)` with no more than two pixels left between the edges. */
function isClippedAway(value: string | undefined, em: number): boolean {
  const [top, right, bottom, left] = (clipEdges(value ?? "") ?? []).map((edge) => pixels(edge, em));
  const near = (one: number | null, other: number | null) => one !== null && other !== null && other - one <= 2;
  return top !== undefined && (near(top, bottom) || near(left, right));
}

// Lines

const PARAGRAPHS = new Set([
  "p", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "ul", "ol", "table", "pre", "listing", "xmp", "plaintext",
]);
const BLOCKS = new Set([
  "address", "article", "aside", "body", "center", "dd", "details", "dialog", "dir", "div", "dl", "dt", "fieldset",
  "figcaption", "figure", "footer", "form", "header", "hgroup", "hr", "html", "legend", "li", "main", "menu", "nav",
  "optgroup", "option", "search", "section", "summary",
]);
const TABLE_PARTS = new Map([
  ["table", "table"], ["caption", "table-caption"], ["thead", "table-header-group"], ["tbody", "table-row-group"],
  ["tfoot", "table-footer-group"], ["tr", "table-row"], ["td", "table-cell"], ["th", "table-cell"],
]);

/** How a tag is displayed, or would be if it were. */
function displayOf(tagName: string, value: string | undefined): string {
  if (value === "initial") return "inline";
  if (value !== undefined && !/^(none|revert|\?)/.test(value)) return value;
  return TABLE_PARTS.get(tagName) ?? (PARAGRAPHS.has(tagName) || BLOCKS.has(tagName) ? "block" : "inline");
}

function lineOf(tagName: string, value: string | undefined): Style["line"] {
  const display = displayOf(tagName, value);
  if (/^(inline|contents|ruby|math|run-in)/.test(display)) return "inline";
  if (display === "table-cell") return "cell";
  return PARAGRAPHS.has(tagName) ? "paragraph" : "block";
}

// Colours

function coloursOf(get: Get, box: Box, parent: Style): Pick<Style, "colour" | "isDrawnTwice" | "ground"> {
  const cutTo = [get("background-clip"), get("-webkit-background-clip")];
  const isDrawnTwice =
    parent.isDrawnTwice || DRAWS_LETTERS.some((property) => isSet(get(property))) || cutTo.some((value) => /text|\?/.test(value ?? ""));
  return {
    colour: isDrawnTwice ? null : colourOf(get("color"), parent.colour),
    isDrawnTwice,
    ground: groundOf(get, box.isMoved || box.overflows ? null : parent.ground),
  };
}

function colourOf(value: string | undefined, parent: Colour | null): Colour | null {
  if (value === undefined || value === "currentcolor") return parent;
  return value === "initial" ? BLACK : readColour(value);
}

function groundOf(get: Get, behind: Colour | null): Colour | null {
  if (isSet(get("background-image")) || isSet(get("box-shadow"))) return null;
  const value = get("background-color") ?? "initial";
  if (!isSet(value)) return behind;
  const colour = readColour(value);
  if (colour === null || colour.alpha === 1) return colour;
  return behind && over(colour, behind);
}

const PICTURES = new Set(["img", "picture", "video", "canvas", "svg", "object", "embed", "iframe", "input", "image"]);

/** Whether a tag draws anything but text. */
function paints(tagName: string, get: Get): boolean {
  const colour = get("background-color");
  return PICTURES.has(tagName) || isSet(get("background-image")) || (isSet(colour) && readColour(colour ?? "")?.alpha !== 0);
}
