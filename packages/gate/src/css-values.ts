// The CSS properties that say whether a text can be seen, and which of their values count.
//
// A browser ignores a value that a property cannot have, and keeps the one before it. What it does with a value that
// is not worked out here nobody can say, so that one is UNKNOWN: it never makes a text hidden.

import { isColour, readColour, toHex } from "./colour.ts";

/** Stands for a value that is not known here. No property can have it, so no email can write it. */
export const UNKNOWN = "?";

/** Of letters, in pixels. */
export const NORMAL_SIZE = 16;
const MAX_VALUE_LENGTH = 200;
const FOR_EVERY_PROPERTY = /^(inherit|initial|unset|revert|revert-layer)$/;

/** These set others. */
const SHORT_FOR = new Map([
  ["font", ["font-size", "line-height"]],
  ["background", ["background-color", "background-image", "background-clip"]],
  ["-webkit-transform", ["transform"]],
]);

/** These can undo any way of hiding. How they do it is not worked out here: with one of them nothing is known of a tag. */
const UNDOES =
  /^(all|animation|animation-name|zoom|scale|translate|rotate|offset(-.+)?|inset(-.+)?|text-align-last|(m(in|ax)-)?(block|inline)-size|padding-(block|inline)(-start|-end)?)$/;
const DOES_NOTHING = /^(none|normal|1|100%)$/;
/** Set for a tag of which nothing is known. */
export const OPEN = "open";

/** Set for a tag with a length of 1,000 pixels or more in a property that is not read here: it may move the text by that. */
export const FAR = "far";
const MOVES_NOTHING = /^(z-index|background-.*|.*radius|mso-.*)$/;
const isFar = (value: string) =>
  value.split(/[ ,()/]+/).some((part) => Math.abs(pixels(part, NORMAL_SIZE) ?? 0) >= 1000);

/** What a declaration sets; nothing when a browser ignores it. */
export function readDeclaration(property: string, text: string, quirks: boolean): [property: string, value: string][] {
  const value = text.toLowerCase().replace(/\s+/g, " ");
  if (UNDOES.test(property)) return DOES_NOTHING.test(value) ? [] : [[OPEN, UNKNOWN]];
  const properties = SHORT_FOR.get(property) ?? [property];
  const read = READERS.get(properties[0]);
  if (!read) return MOVES_NOTHING.test(property) || !isFar(value) ? [] : [[FAR, UNKNOWN]];
  if (value.length > MAX_VALUE_LENGTH) return properties.map((name) => [name, UNKNOWN]);
  if (FOR_EVERY_PROPERTY.test(value)) return properties.map((name) => [name, value]);
  if (value === "" || value === UNKNOWN) return [];
  if (property === "background") return readBackground(value);
  if (property === "font") return readFont(value);
  const found = read(value, quirks);
  return found === null ? [] : [[properties[0], found]];
}

/** Gives the value, UNKNOWN, or null when the property cannot have it. `quirks`: the page has no doctype. */
type Reader = (value: string, quirks: boolean) => string | null;

/** What a function gives, and what only some browsers have, is not known here. */
const isOpen = (value: string) => value.includes("(") || /(^| )-(webkit|moz|ms|o)-/.test(value);

const words = (list: string): Reader => {
  const known = new Set(list.split(/\s+/));
  return (value) => {
    if (value.split(" ").every((word) => known.has(word))) return value;
    return isOpen(value) ? UNKNOWN : null;
  };
};

/** A size without a unit counts only in pages without a doctype. A webmail shows these in a page that has one. */
const lengths = (list: string, least = 0): Reader => {
  const known = new Set(list.split(" "));
  return (value, quirks) => {
    if (isOpen(value)) return UNKNOWN;
    const found = value
      .split(" ")
      .filter((part) => !known.has(part))
      .map(readLength);
    if (found.some((length) => length === null || length.number < least)) return null;
    if (found.some((length) => length?.unit === "" && length.number !== 0)) return quirks ? UNKNOWN : null;
    return value;
  };
};

/** The same goes for a colour without its "#". */
const colour: Reader = (value, quirks) => {
  if (isColour(value) || readColour(value)) return value;
  return isOpen(value) || (quirks && /^[0-9a-f]{1,6}$/.test(value)) ? UNKNOWN : null;
};

const opacity: Reader = (value) => {
  if (isOpen(value)) return UNKNOWN;
  return /^%?$/.test(readLength(value)?.unit ?? "none") ? value : null;
};

const picture: Reader = (value) => (value === "none" || value.includes("(") ? value : null);
/** One that falls inside a box lies on its ground. */
const shadow: Reader = (value) => (/\binset\b|\bvar\(/.test(value) ? UNKNOWN : "none");
const clip: Reader = (value) => (value === "auto" || clipEdges(value) ? value : isOpen(value) ? UNKNOWN : null);
const anything: Reader = (value) => (isOpen(value) ? UNKNOWN : value);
/** A number alone, or a share, is one of the letters' size. */
const lineHeight: Reader = (value) => {
  const { number, unit } = readLength(value) ?? { number: 0, unit: null };
  if (unit === null) return value === "normal" ? value : isOpen(value) ? UNKNOWN : null;
  return unit === "" ? `${number}em` : unit === "%" ? `${number / 100}em` : value;
};

export const EDGES = "left right top bottom".split(" ");
export const PADDINGS = "padding padding-left padding-right padding-top padding-bottom".split(" ");
export const MARGINS = `margin margin-left margin-right margin-top margin-bottom margin-inline margin-inline-start
  margin-inline-end margin-block margin-block-start margin-block-end`.split(/\s+/);
export const SIZES = "width min-width height min-height flex flex-basis line-height".split(" ");

const each = (properties: string | readonly string[], reader: Reader): [string, Reader][] =>
  (typeof properties === "string" ? properties.split(/\s+/) : properties).map((property) => [property, reader]);

const READERS = new Map<string, Reader>([
  ...each(
    "display",
    words(`none contents block inline flow flow-root table flex grid ruby math list-item run-in inline-block inline-table
      inline-flex inline-grid table-row table-cell table-row-group table-header-group table-footer-group table-column
      table-column-group table-caption ruby-base ruby-text -webkit-box -webkit-flex`),
  ),
  ...each("visibility", words("visible hidden collapse")),
  ...each("position", words("static relative absolute fixed sticky")),
  ...each("overflow", words("visible hidden clip scroll auto overlay")),
  ...each(
    "white-space",
    words("normal pre nowrap pre-wrap pre-line break-spaces collapse preserve preserve-breaks wrap"),
  ),
  ...each("opacity", opacity),
  ...each("color background-color", colour),
  ...each("background-image", picture),
  ...each("box-shadow", shadow),
  ...each("clip", clip),
  ...each("font-size", lengths("xx-small x-small small medium large x-large xx-large xxx-large smaller larger math")),
  ...each("line-height", lineHeight),
  ...each("text-align", words("start end left right center justify match-parent")),
  ...each("direction", words("ltr rtl")),
  ...each("float", words("none left right inline-start inline-end")),
  ...each("text-indent", lengths("hanging each-line", -Infinity)),
  ...each([...EDGES, ...MARGINS], lengths("auto", -Infinity)),
  ...each("height width min-height min-width", lengths("auto min-content max-content fit-content stretch")),
  ...each("max-height max-width", lengths("none min-content max-content fit-content stretch")),
  ...each(PADDINGS, lengths("")),
  // Of these it mostly matters whether they are set.
  ...each(
    `flex flex-grow flex-basis grid-area grid-row grid-column transform filter mix-blend-mode text-shadow background-clip
    -webkit-background-clip -webkit-text-fill-color -webkit-text-stroke -webkit-text-stroke-width`,
    anything,
  ),
]);

/** Gives the value of a property; undefined where the tag has what the tag around it has, or what is usual for it. */
export type Get = (property: string) => string | undefined;

/** The values of a tag of which nothing is known. */
export const NOTHING_KNOWN: ReadonlyMap<string, string> = new Map(
  [...READERS.keys()].map((property) => [property, UNKNOWN]),
);

const UNIT = /^(|%|px|cm|mm|q|in|pc|pt|r?(em|ex|ch|cap|ic|lh)|[sld]?v([whib]|min|max)|cq([whib]|min|max))$/;

/** A number with its unit, "" for none; null for anything else. */
export function readLength(value: string): { number: number; unit: string } | null {
  const [, number, unit] = /^([+-]?(?:\d+|\d*\.\d+)(?:e[+-]?\d+)?)([a-z]*|%)$/.exec(value) ?? [];
  return number !== undefined && UNIT.test(unit) ? { number: Number(number), unit } : null;
}

const PIXELS: Record<string, number> = {
  "": 1,
  px: 1,
  pt: 4 / 3,
  pc: 16,
  in: 96,
  cm: 96 / 2.54,
  mm: 96 / 25.4,
  q: 96 / 101.6,
  rem: NORMAL_SIZE,
};

/** A length in pixels; null when it is none or depends on something that is not known here. */
export function pixels(value: string | undefined, em: number): number | null {
  const length = value === undefined ? null : readLength(value);
  if (length === null || length.unit === "%") return null;
  const { number, unit } = length;
  if (number === 0) return 0;
  if (unit === "em") return number * em;
  if (unit === "ex" || unit === "ch") return (number * em) / 2;
  return Object.hasOwn(PIXELS, unit) ? number * PIXELS[unit] : null;
}

/** Whether a value does something. One that is not known may do something. */
export function isSet(value: string | undefined): boolean {
  if (value === undefined) return false;
  return value
    .split(" ")
    .some((part) => !/^(none|auto|normal|initial|revert|revert-layer|[+-]?[0.]+[a-z%]*)$/.test(part));
}

/** The four edges in `rect(top, right, bottom, left)`; null for anything else. */
export function clipEdges(value: string): string[] | null {
  const inside = /^rect\( ?([^()]*?) ?\)$/.exec(value)?.[1];
  const edges = inside?.split(inside.includes(",") ? / ?, ?/ : " ") ?? [];
  const isEdge = (edge: string) => {
    const { number, unit } = readLength(edge) ?? { number: 1, unit: "" };
    return edge === "auto" || (unit === "" ? number === 0 : unit !== "%");
  };
  return edges.length === 4 && edges.every(isEdge) ? edges : null;
}

const BEFORE_FONT_SIZE = `normal|italic|oblique|-?[\\d.]+deg|small-caps|bold|bolder|lighter|\\d+|(?:(?:ultra|extra|semi)-)?(?:condensed|expanded)`;
const FONT = new RegExp(`^(?:(?:${BEFORE_FONT_SIZE}) )*(\\S+?) ?(?:/ ?(\\S+))? \\S`);

/** The sizes in `italic 700 12px/1 Arial`: they stand behind the style and the weight, and before a name. */
function readFont(value: string): [property: string, value: string][] {
  const isUnknown = isOpen(value) || /^(caption|icon|menu|message-box|small-caption|status-bar)$/.test(value);
  const [, size = "", height = "normal"] = FONT.exec(value) ?? [];
  const fontSize = isUnknown ? UNKNOWN : READERS.get("font-size")?.(size, false);
  const ofLine = isUnknown ? UNKNOWN : lineHeight(height, false);
  return fontSize && ofLine
    ? [
        ["font-size", fontSize],
        ["line-height", ofLine],
      ]
    : [];
}

const PICTURE = /^(url|(-[a-z]+-)?(image|cross-fade|element|paint|image-set|[a-z-]*gradient))\(\)$/;
const BACKGROUND_WORDS = new Set(
  `none repeat repeat-x repeat-y no-repeat space round scroll fixed local top bottom left right center border-box
  padding-box content-box text cover contain auto`.split(/\s+/),
);

function readBackground(value: string): [property: string, value: string][] {
  const inHex = value.replace(/(rgb|hsl)a?\([^()]*\)/g, (colour) => toHex(readColour(colour)) ?? colour);
  const parts = withoutBrackets(inHex)
    .split(/[ ,/]+/)
    .filter((part) => part !== "");
  const pictures = parts.filter((part) => PICTURE.test(part));
  const others = parts.filter((part) => !PICTURE.test(part) && !BACKGROUND_WORDS.has(part) && !readLength(part));
  const isUnknown = others.some((part) => part.endsWith("()"));
  if (!isUnknown && (others.length > 1 || !others.every(isColour))) return [];
  return [
    ["background-color", isUnknown ? UNKNOWN : (others[0] ?? "transparent")],
    ["background-image", pictures[0] ?? "none"],
    ["background-clip", parts.includes("text") ? "text" : "border-box"],
  ];
}

/** `a:not(.b, .c)[d]` as `a:not()[]`. */
export function withoutBrackets(text: string): string {
  if (!/[([]/.test(text)) return text;
  let kept = "";
  let depth = 0;
  for (const sign of text) {
    if (sign === ")" || sign === "]") depth = Math.max(0, depth - 1);
    if (depth === 0) kept += sign;
    if (sign === "(" || sign === "[") depth++;
  }
  return kept;
}
