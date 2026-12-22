// How far out of view a text is.
//
// Only a browser can say where a text stands. But when its box is moved 9,999 pixels to the left, and all that may bring
// it back comes to less than that, nobody sees it. So the lengths on its tag and on the tags around it are added up,
// whatever their direction, and one that cannot be worked out counts as endless. What stands before the text in the
// email is left out, though a picture as wide as that in its line, or a page as long above it, would bring it back, too.

import { EDGES, FAR, type Get, isSet, MARGINS, PADDINGS, pixels, readLength, SIZES, UNKNOWN } from "./css-values.ts";

/** Where the text of a tag stands. All of it goes on to the tags inside. Lengths are in pixels. */
export interface Place {
  /** How far at most the tag and those around it move the text. */
  moves: number;
  /** How far at least they take it out of view, its indent aside; less than 0 when it may be seen. */
  outBy: number;
  align: string;
  direction: string;
  indent: number;
  /** Where at most the first line of its block starts; less than 0 is out of view. */
  lineStart: number;
}

/** As many pixels to the left of a page or above it nothing of a text can be seen. */
const FAR_OUT = 500;
/** Where the tags around a text are laid out as usual, they put it somewhere in the window, */
const WIDEST_WINDOW = 4000;
/** and none of them is larger than this. */
const WIDEST_EMAIL = 1000;

export const ON_PAGE: Place = { moves: 0, outBy: -FAR_OUT, align: "start", direction: "ltr", indent: 0, lineStart: 0 };

export function isOutOfView({ outBy, indent }: Place): boolean {
  return outBy >= Math.abs(indent);
}

/** A far indent takes the first line of a block out of view, but no more of it than the indent is long. */
export function isIndentedAway({ lineStart }: Place, lineLength: number): boolean {
  return lineStart <= -FAR_OUT && lineLength <= -lineStart;
}

/** Of each edge, in the same order. */
const OPPOSITES = "right left bottom top".split(" ");
const ROOM = [...MARGINS, ...PADDINGS];

export function placeOf(get: Get, isInline: boolean, fontSize: number, parent: Place): Place {
  const position = get("position") ?? "static";
  const isLoose = position === "absolute" || position === "fixed";
  const { out, back, size } = movesOf(get, fontSize, isLoose || position === "relative");
  const outByItself = out - back - parent.moves - Math.max(isLoose ? FAR_OUT : WIDEST_WINDOW, size);
  // What is in a box that is out of view is so, too, unless it is moved back. Any move may be one back.
  const outWithParent = isLoose || position === UNKNOWN ? outByItself : parent.outBy - out - back - size;

  const display = get("display") ?? "";
  // Each part of a flexible box has lines of its own, wherever they may start.
  const align = /flex|grid|\?/.test(display) ? UNKNOWN : (get("text-align") ?? parent.align);
  const direction = get("direction") ?? parent.direction;
  const ownIndent = get("text-indent");
  const indent =
    ownIndent === undefined ? parent.indent : (pixels(ownIndent, fontSize) ?? longest(ownIndent, fontSize));
  const moves = parent.moves + out + back;
  const hasOwnLines = !isInline || isLoose || isSet(get("float")) || /^inline-/.test(display);
  return {
    moves,
    outBy: Math.max(outByItself, outWithParent),
    align,
    direction,
    indent,
    lineStart: hasOwnLines ? moves + lineStartOf(align, direction, indent) : parent.lineStart + out + back,
  };
}

/** The side where a line starts. */
const START: Partial<Record<string, string>> = { ltr: "left", rtl: "right" };

/** Where the first line of a block starts at most, seen from the block. */
function lineStartOf(align: string, direction: string, indent: number): number {
  if (/^(start|justify|initial)$/.test(align) || align === START[direction]) return indent;
  // A centred line starts halfway between the indent and the end of the block. Any other may start in view.
  return align === "center" ? (indent + WIDEST_WINDOW) / 2 : 0;
}

/** How far the style of one tag takes its text out of view, how far at most it may bring it back, and how large it is. */
function movesOf(get: Get, fontSize: number, isMovable: boolean): { out: number; back: number; size: number } {
  const size = Math.max(fontSize, ...SIZES.map((property) => longest(get(property), fontSize, 100)));
  let back = isSet(get("transform")) || isSet(get(FAR)) ? Number.POSITIVE_INFINITY : Math.max(0, size - WIDEST_EMAIL);
  for (const property of ROOM) back += longest(get(property), fontSize);
  let out = 0;
  EDGES.forEach((edge, i) => {
    const length = pixels(get(edge), fontSize) ?? 0;
    const isAlone = (get(OPPOSITES[i]) ?? "auto") === "auto";
    if (isMovable && isAlone && length < 0) out = Math.max(out, -length);
    else back += longest(get(edge), fontSize);
  });
  return { out, back, size };
}

/** The longest length in a value. A share, such as 5%, is one of the widest window, less the first `free` per cent. */
function longest(value: string | undefined, fontSize: number, free = 0): number {
  if (value === undefined) return 0;
  if (value.includes(UNKNOWN)) return Number.POSITIVE_INFINITY;
  let length = 0;
  for (const part of value.split(" ")) {
    const share = Math.max(0, Math.abs(readLength(part)?.number ?? 0) - free) / 100;
    length = Math.max(length, Math.abs(pixels(part, fontSize) ?? share * WIDEST_WINDOW));
  }
  return length;
}
