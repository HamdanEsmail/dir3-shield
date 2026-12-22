// Reads style sheets: which tags a rule is for, and what it sets. A rule that may count or not, because something in it
// cannot be checked here, is not left out: it says so.

import { isRead, readDeclaration, withoutBrackets } from "./css-values.ts";

export interface Declaration {
  value: string;
  important: boolean;
}

export interface Selector {
  /** What the tag must have: `td`, `.note`, `#total`. */
  names: string[];
  /** What the tags around it must have, the nearest one first; `direct`: with no other tag in between. */
  around: { names: string[]; direct: boolean }[];
  /** Whether it asks for nothing but that. */
  isSure: boolean;
  weight: number;
}

export interface Rule extends Selector {
  declarations: ReadonlyMap<string, Declaration>;
}

/** `quirks`: the page has no doctype, and browsers are less strict with it. */
export function readRules(css: string, media: string, quirks: boolean): Rule[] {
  const rules: Rule[] = [];
  for (const { before, pieces, applies } of readBlocks(withPlainSigns(css), whenOnScreen(media))) {
    if (before.startsWith("@") || applies === "never") continue;
    const declarations = readDeclarations(pieces, quirks);
    const selectors = withoutBrackets(before).split(",");
    // With an empty selector in the list, a browser ignores the whole rule.
    if (declarations.size === 0 || selectors.some((selector) => selector.trim() === "")) continue;
    const read = selectors.map((selector) => readSelector(selector, quirks)).filter((selector) => selector !== null);
    // It ignores the whole rule for a wrong selector, too, and one that is not read here may be wrong.
    const isSure = applies === "always" && read.every((selector) => selector.isSure);
    for (const selector of read) rules.push({ ...selector, isSure, declarations });
  }
  return rules;
}

/** The declarations of a style attribute. */
export function readStyle(style: string, quirks: boolean): ReadonlyMap<string, Declaration> {
  const [block] = readBlocks(`{${withPlainSigns(style).replace(/[{}]/g, "?")}`, "always");
  return readDeclarations(block.pieces, quirks);
}

// Signs and blocks

/** A comment, an escaped character, a text in quotes, a web address: no sign in it has a meaning of its own. */
const OPAQUE =
  /\/\*[^]*?(?:\*\/|$)|\\(?:([0-9a-f]{1,6})\s?|[^]?)|"[^"\\\n]*(?:\\[^][^"\\\n]*){0,9999}"?|'[^'\\\n]*(?:\\[^][^'\\\n]*){0,9999}'?|url\(\s*[^"'\s)][^)]*\)?/gi;

function withPlainSigns(css: string): string {
  return css.replace(OPAQUE, (found, code: string | undefined) => {
    if (found.startsWith("/*")) return " ";
    if (!found.startsWith("\\")) return /^url/i.test(found) ? "url()" : '""';
    const number = code === undefined ? found.charCodeAt(1) : Number.parseInt(code, 16);
    const letter = String.fromCodePoint(number < 128 ? number : 0);
    return /[\w-]/.test(letter) ? letter : "?";
  });
}

type Applies = "always" | "never" | "maybe";

interface Block {
  /** What stands before its brace: selectors, or an at-rule such as "@media print". */
  before: string;
  /** What stands between the semicolons in it. */
  pieces: string[];
  applies: Applies;
  /** What `applies` is for the blocks inside it. */
  inside: Applies;
  around: Block | null;
}

const CLOSED_BY: Partial<Record<string, string>> = { "(": ")", "[": "]", "{": "}" };

/** The blocks of a style sheet, also those inside others. */
function readBlocks(css: string, applies: Applies): Block[] {
  const blocks: Block[] = [];
  const awaited: string[] = []; // what closes the round and square brackets that are open, and all that is in them
  let block: Block | null = null;
  let start = 0;
  for (const { 0: sign, index } of css.matchAll(/[(){}[\];]/g)) {
    const closing = CLOSED_BY[sign];
    if (awaited.length > 0 || sign === "(" || sign === "[") {
      if (sign === awaited[awaited.length - 1]) awaited.pop();
      else if (closing) awaited.push(closing);
      continue;
    }
    if (sign === "{") {
      block = openBlock(css.slice(start, index), block, applies);
      blocks.push(block);
    } else if (block && sign !== ")" && sign !== "]") {
      block.pieces.push(css.slice(start, index));
      if (sign === "}") block = block.around;
    } else {
      continue; // outside of all blocks these signs belong to the next selector, which is wrong then
    }
    start = index + 1;
  }
  // The end closes whatever is still open.
  block?.pieces.push(css.slice(start) + awaited.reverse().join(""));
  return blocks;
}

function openBlock(text: string, around: Block | null, inSheet: Applies): Block {
  const own = text
    .replace(/<!--|-->/g, " ")
    .replace(/^(?:\s*@[^;]*;){1,9999}/, "")
    .trim(); // "@import …;"
  // In a rule, "@media" and the like hold more for some of its tags. Which ones is not looked up.
  const before = own.startsWith("@") && around && !around.before.startsWith("@") ? "*" : own;
  const applies = around ? around.inside : inSheet;
  return { before, pieces: [], applies, inside: bothApply(applies, whenInside(own)), around };
}

function whenInside(before: string): Applies {
  if (/^@media\b/i.test(before)) return whenOnScreen(before.slice("@media".length));
  if (/^@(-[a-z]+-)?keyframes\b/i.test(before)) return "never"; // its blocks are for moments, not for tags
  return "maybe"; // @supports, @layer and the like, or a rule inside a rule
}

/** When the rules for a kind of screen or paper count for someone who reads an email on a screen. */
function whenOnScreen(media: string): Applies {
  const query = media.trim();
  if (/^((only\s+)?(all|screen))?$/i.test(query)) return "always";
  return /^(only\s+)?print\b[^,]*$/i.test(query) ? "never" : "maybe";
}

function bothApply(one: Applies, other: Applies): Applies {
  if (one === "never" || other === "never") return "never";
  return one === "always" ? other : "maybe";
}

// Selectors

const NAME = "(?:-?[a-z_\\u0080-\\uffff]|--)[\\w\\u0080-\\uffff-]*";
const TAG_PART = `(?=[^ >+~])(?:\\*|${NAME})?(?:[.#]${NAME})*`;
const SURE_SELECTOR = new RegExp(`^${TAG_PART}(?: (?:> )?${TAG_PART})*$`, "i");
const ONE_NAME = new RegExp(`^[.#]?${NAME}$`, "i");
const MAX_SELECTOR_LENGTH = 1000;
/** Text that CSS itself draws, or a tag that someone points at: none of it is how the tag looks to a reader. */
const NOT_THE_TAG = /::?(before|after)$|:(hover|active|focus(-within|-visible)?)(?![\w-])/i;

/** Reads what can be checked: names of tags, classes and ids, on the tag itself and on those around it. */
function readSelector(text: string, quirks: boolean): Selector | null {
  const selector = text.replace(/[>+~]/g, " $& ").trim().replace(/\s+/g, " ");
  if (NOT_THE_TAG.test(selector)) return null;
  const isShort = selector.length <= MAX_SELECTOR_LENGTH;
  const parts = selector.split(" ").reverse();
  const names = namesIn(parts[0], quirks);
  const around: Selector["around"] = [];
  for (let i = 1; isShort && i < parts.length; i++) {
    const link = /^[>+~]$/.test(parts[i]) ? parts[i++] : " ";
    if (link === "+" || link === "~") continue; // this one stands beside the tag, not around it
    around.push({ names: namesIn(parts[i] ?? "", quirks), direct: link === ">" });
  }
  const all = [names, ...around.map((part) => part.names)].flat();
  const count = (kind: RegExp) => Math.min(99, all.filter((name) => kind.test(name)).length);
  const weight = count(/^#/) * 10_000 + count(/^\./) * 100 + count(/^[^.#]/);
  return { names, around, isSure: isShort && SURE_SELECTOR.test(selector), weight };
}

function namesIn(part: string, quirks: boolean): string[] {
  const names = (part.match(/[.#:]?[^.#:()[\]*]+/g) ?? []).filter((name) => ONE_NAME.test(name));
  return names.map((name) => (quirks || /^[^.#]/.test(name) ? name.toLowerCase() : name));
}

// Declarations

function readDeclarations(pieces: readonly string[], quirks: boolean): Map<string, Declaration> {
  const declarations = new Map<string, Declaration>();
  for (const piece of pieces) {
    const colon = piece.indexOf(":");
    const property = piece.slice(0, Math.max(0, colon)).trim().toLowerCase();
    if (!isRead(property)) continue;
    const value = piece.slice(colon + 1).trim();
    const mark = value.lastIndexOf("!");
    const important = mark !== -1 && /^\s*important$/i.test(value.slice(mark + 1));
    for (const [name, read] of readDeclaration(property, important ? value.slice(0, mark).trim() : value, quirks)) {
      if (important || !declarations.get(name)?.important) declarations.set(name, { value: read, important });
    }
  }
  return declarations;
}
