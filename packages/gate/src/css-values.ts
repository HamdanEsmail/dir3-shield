// The CSS properties that say whether a text can be seen, and which of their values count.
//
// A browser ignores a value that a property cannot have, and keeps the one before it. What it does with a value that
// is not worked out here nobody can say, so that one is UNKNOWN: it never makes a text hidden.

import { isColour, readColour, toHex } from "./colour.ts";

/** Stands for a value that is not known here. No property can have it, so no email can write it. */
export const UNKNOWN = "?";

const MAX_VALUE_LENGTH = 200;
const FOR_EVERY_PROPERTY = /^(inherit|initial|unset|revert|revert-layer)$/;

/** `font` and `background` set several properties at once. */
const SHORT_FOR = new Map([
  ["font", ["font-size"]],
  ["background", ["background-color", "background-image", "background-clip"]],
]);

/** These can undo any way of hiding. How they do it is not worked out here: with one of them nothing is known of a tag. */
const UNDOES =
  /^(all|animation|animation-name|zoom|scale|translate|inset(-.+)?|(m(in|ax)-)?(block|inline)-size|padding-(block|inline)(-start|-end)?)$/;
const DOES_NOTHING = /^(none|normal|1|100%)$/;
/** Set for a tag of which nothing is known. */
export const OPEN = "open";

export function isRead(property: string): boolean {
  return READERS.has(property) || SHORT_FOR.has(property) || UNDOES.test(property);
}

/** The properties that a declaration sets, with their values; none when a browser ignores it. */
export function readDeclaration(property: string, text: string, quirks: boolean): [property: string, value: string][] {
  const properties = UNDOES.test(property) ? [OPEN] : (SHORT_FOR.get(property) ?? [property]);
  if (text.length > MAX_VALUE_LENGTH) return properties.map((name) => [name, UNKNOWN]);
  const value = text.toLowerCase().replace(/\s+/g, " ");
  if (properties[0] === OPEN) return DOES_NOTHING.test(value) ? [] : [[OPEN, UNKNOWN]];
  if (FOR_EVERY_PROPERTY.test(value)) return properties.map((name) => [name, value]);
  if (value === "" || value === UNKNOWN) return [];
  if (property === "background") return readBackground(value);
  const read = property === "font" ? readFont(value) : READERS.get(property)?.(value, quirks);
  return typeof read === "string" ? [[properties[0], read]] : [];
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

const each = (properties: string, reader: Reader): [string, Reader][] =>
  properties.split(/\s+/).map((property) => [property, reader]);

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
  ...each("text-indent", lengths("hanging each-line", -Infinity)),
  ...each("left right top bottom", lengths("auto", -Infinity)),
  ...each("height width min-height min-width", lengths("auto min-content max-content fit-content stretch")),
  ...each("max-height max-width", lengths("none min-content max-content fit-content stretch")),
  ...each("padding padding-left padding-right padding-top padding-bottom", lengths("")),
  // Of these it only matters whether they are set.
  ...each(
    `margin margin-left margin-right margin-top margin-bottom flex flex-grow flex-basis grid-area grid-row grid-column
    transform filter mix-blend-mode text-shadow background-clip -webkit-background-clip -webkit-text-fill-color
    -webkit-text-stroke -webkit-text-stroke-width`,
    anything,
  ),
]);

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
const FONT = new RegExp(`^(?:(?:${BEFORE_FONT_SIZE}) )*(\\S+?) ?(?:/ ?\\S+)? \\S`);

/** The size in `italic 700 12px/1 Arial`: it stands behind the style and the weight, and before a name. */
function readFont(value: string): string | null | undefined {
  if (isOpen(value) || /^(caption|icon|menu|message-box|small-caption|status-bar)$/.test(value)) return UNKNOWN;
  const size = FONT.exec(value)?.[1];
  return size && READERS.get("font-size")?.(size, false);
}

const PICTURE = /^(url|(-[a-z]+-)?(image|cross-fade|element|paint|image-set|[a-z-]*gradient))\(\)$/;
const BACKGROUND_WORDS = new Set(
  `none repeat repeat-x repeat-y no-repeat space round scroll fixed local top bottom left right center border-box
  padding-box content-box text cover contain auto`.split(/\s+/),
);

function readBackground(value: string): [property: string, value: string][] {
  const inHex = value.replace(/rgba?\([^()]*\)/g, (rgb) => toHex(readColour(rgb)) ?? rgb);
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
