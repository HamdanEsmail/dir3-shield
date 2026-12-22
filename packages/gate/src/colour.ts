// Colours as CSS writes them, and how well one can be told from another.

export interface Colour {
  red: number;
  green: number;
  blue: number;
  alpha: number;
}

export const BLACK: Colour = { red: 0, green: 0, blue: 0, alpha: 1 };
export const WHITE: Colour = { red: 255, green: 255, blue: 255, alpha: 1 };

/** The colour names of CSS, each with its value. */
const NAMED = new Map(
  `aliceblue f0f8ff|antiquewhite faebd7|aqua 00ffff|aquamarine 7fffd4|azure f0ffff|beige f5f5dc|bisque ffe4c4|black 000000
  |blanchedalmond ffebcd|blue 0000ff|blueviolet 8a2be2|brown a52a2a|burlywood deb887|cadetblue 5f9ea0|chartreuse 7fff00
  |chocolate d2691e|coral ff7f50|cornflowerblue 6495ed|cornsilk fff8dc|crimson dc143c|cyan 00ffff|darkblue 00008b
  |darkcyan 008b8b|darkgoldenrod b8860b|darkgray a9a9a9|darkgreen 006400|darkgrey a9a9a9|darkkhaki bdb76b
  |darkmagenta 8b008b|darkolivegreen 556b2f|darkorange ff8c00|darkorchid 9932cc|darkred 8b0000|darksalmon e9967a
  |darkseagreen 8fbc8f|darkslateblue 483d8b|darkslategray 2f4f4f|darkslategrey 2f4f4f|darkturquoise 00ced1
  |darkviolet 9400d3|deeppink ff1493|deepskyblue 00bfff|dimgray 696969|dimgrey 696969|dodgerblue 1e90ff|firebrick b22222
  |floralwhite fffaf0|forestgreen 228b22|fuchsia ff00ff|gainsboro dcdcdc|ghostwhite f8f8ff|gold ffd700|goldenrod daa520
  |gray 808080|green 008000|greenyellow adff2f|grey 808080|honeydew f0fff0|hotpink ff69b4|indianred cd5c5c|indigo 4b0082
  |ivory fffff0|khaki f0e68c|lavender e6e6fa|lavenderblush fff0f5|lawngreen 7cfc00|lemonchiffon fffacd|lightblue add8e6
  |lightcoral f08080|lightcyan e0ffff|lightgoldenrodyellow fafad2|lightgray d3d3d3|lightgreen 90ee90|lightgrey d3d3d3
  |lightpink ffb6c1|lightsalmon ffa07a|lightseagreen 20b2aa|lightskyblue 87cefa|lightslategray 778899
  |lightslategrey 778899|lightsteelblue b0c4de|lightyellow ffffe0|lime 00ff00|limegreen 32cd32|linen faf0e6
  |magenta ff00ff|maroon 800000|mediumaquamarine 66cdaa|mediumblue 0000cd|mediumorchid ba55d3|mediumpurple 9370db
  |mediumseagreen 3cb371|mediumslateblue 7b68ee|mediumspringgreen 00fa9a|mediumturquoise 48d1cc|mediumvioletred c71585
  |midnightblue 191970|mintcream f5fffa|mistyrose ffe4e1|moccasin ffe4b5|navajowhite ffdead|navy 000080|oldlace fdf5e6
  |olive 808000|olivedrab 6b8e23|orange ffa500|orangered ff4500|orchid da70d6|palegoldenrod eee8aa|palegreen 98fb98
  |paleturquoise afeeee|palevioletred db7093|papayawhip ffefd5|peachpuff ffdab9|peru cd853f|pink ffc0cb|plum dda0dd
  |powderblue b0e0e6|purple 800080|rebeccapurple 663399|red ff0000|rosybrown bc8f8f|royalblue 4169e1|saddlebrown 8b4513
  |salmon fa8072|sandybrown f4a460|seagreen 2e8b57|seashell fff5ee|sienna a0522d|silver c0c0c0|skyblue 87ceeb
  |slateblue 6a5acd|slategray 708090|slategrey 708090|snow fffafa|springgreen 00ff7f|steelblue 4682b4|tan d2b48c
  |teal 008080|thistle d8bfd8|tomato ff6347|turquoise 40e0d0|violet ee82ee|wheat f5deb3|white ffffff|whitesmoke f5f5f5
  |yellow ffff00|yellowgreen 9acd32|transparent 00000000`
    .split(/\s*\|/)
    .map((pair) => pair.split(" ") as [name: string, digits: string]),
);

/** Names for whatever colour the reader's device uses in that place. */
const OF_THE_DEVICE = new Set(
  `accentcolor accentcolortext activeborder activecaption activetext appworkspace background buttonborder buttonface
  buttonhighlight buttonshadow buttontext canvas canvastext captiontext currentcolor field fieldtext graytext highlight
  highlighttext inactiveborder inactivecaption inactivecaptiontext infobackground infotext linktext mark marktext menu
  menutext scrollbar selecteditem selecteditemtext threeddarkshadow threedface threedhighlight threedlightshadow
  threedshadow visitedtext window windowframe windowtext`.split(/\s+/),
);

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/;
const NUMBER = "[+-]?(?:\\d+|\\d*\\.\\d+)";
const PART = `(${NUMBER}%?)`;
/** The older form of a function has commas, the newer one spaces, and a slash before the alpha. */
const written = (name: string, start: string) => ({
  withCommas: new RegExp(`^${name}a?\\( ?${start} ?, ?${PART} ?, ?${PART} ?(?:, ?${PART} ?)?\\)$`),
  withSpaces: new RegExp(`^${name}a?\\( ?${start} ${PART} ${PART} ?(?:/ ?${PART} ?)?\\)$`),
});
const RGB = written("rgb", PART);
const HSL = written("hsl", `(${NUMBER}(?:deg|grad|rad|turn)?)`);
const FULL_TURN: Record<string, number> = { "": 360, deg: 360, grad: 400, rad: 2 * Math.PI, turn: 1 };

/** Whether CSS has this colour, functions left aside. */
export function isColour(value: string): boolean {
  return NAMED.has(value) || OF_THE_DEVICE.has(value) || HEX.test(value);
}

/** null for a colour whose value is not known here: a name of the device's, or a function other than rgb() and hsl(). */
export function readColour(value: string): Colour | null {
  const digits = NAMED.get(value) ?? HEX.exec(value)?.[1];
  if (digits !== undefined) {
    const pairs = digits.length < 6 ? [...digits].map((digit) => digit + digit) : (digits.match(/../g) ?? []);
    const [red, green, blue, alpha = 255] = pairs.map((pair) => Number.parseInt(pair, 16));
    return { red, green, blue, alpha: alpha / 255 };
  }
  return readRgb(value) ?? readHsl(value);
}

function readRgb(value: string): Colour | null {
  const withCommas = RGB.withCommas.exec(value);
  const parts = (withCommas ?? RGB.withSpaces.exec(value))?.slice(1);
  if (!parts) return null;
  const percents = parts.slice(0, 3).filter((part) => part.endsWith("%")).length;
  if (withCommas && percents % 3 !== 0) return null; // the older form does not mix the two
  const [red, green, blue] = parts.slice(0, 3).map((part) => readPart(part, 255));
  return { red, green, blue, alpha: readPart(parts[3] ?? "1", 1) };
}

/** By the formula of CSS Color 4. */
function readHsl(value: string): Colour | null {
  const withCommas = HSL.withCommas.exec(value);
  const [hue, ...shares] = (withCommas ?? HSL.withSpaces.exec(value))?.slice(1) ?? [];
  if (hue === undefined) return null;
  if (withCommas && !shares.slice(0, 2).every((share) => share.endsWith("%"))) return null; // the older form has the sign
  const turns = Number.parseFloat(hue) / FULL_TURN[hue.replace(/[^a-z]/g, "")];
  const [saturation, lightness] = shares.slice(0, 2).map((share) => readPart(share, 100) / 100);
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const channel = (n: number) => {
    const place = (((n + 12 * turns) % 12) + 12) % 12;
    return 255 * (lightness - reach * Math.max(-1, Math.min(place - 3, 9 - place, 1)));
  };
  return { red: channel(0), green: channel(8), blue: channel(4), alpha: readPart(shares[2] ?? "1", 1) };
}

/** A part of a colour, as a number up to `whole` or as a share of it. */
function readPart(part: string, whole: number): number {
  const number = Number.parseFloat(part);
  return Math.min(whole, Math.max(0, part.endsWith("%") ? (number / 100) * whole : number));
}

export function toHex(colour: Colour | null): string | null {
  if (!colour) return null;
  const parts = [colour.red, colour.green, colour.blue, colour.alpha * 255];
  return `#${parts.map((part) => Math.round(part).toString(16).padStart(2, "0")).join("")}`;
}

/** The colour a person sees when `top` lies on `ground`. */
export function over(top: Colour, ground: Colour): Colour {
  const mix = (one: number, other: number) => one * top.alpha + other * (1 - top.alpha);
  return {
    red: mix(top.red, ground.red),
    green: mix(top.green, ground.green),
    blue: mix(top.blue, ground.blue),
    alpha: 1,
  };
}

/** The contrast ratio of WCAG 2: 1 for the same colour, 21 for black on white. */
export function contrast(one: Colour, other: Colour): number {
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
