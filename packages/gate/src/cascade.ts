// Works out which values count for a tag: those of the strongest rule, as in a browser. Where a rule that may count or
// not would be stronger than the others, the value is UNKNOWN.

import type { DefaultTreeAdapterTypes } from "parse5";

import { readColour } from "./colour.ts";
import { type Declaration, readRules, readStyle, type Rule } from "./css.ts";
import { FAR, MARGINS, NOTHING_KNOWN, OPEN, PADDINGS, SIZES, UNKNOWN } from "./css-values.ts";

type Element = DefaultTreeAdapterTypes.Element;

/** For each property that is set the value that counts, or what is known of it. */
export type Values = ReadonlyMap<string, string>;

export interface Sheet {
  css: string;
  /** The `media` attribute of its tag. */
  media: string;
}

export function attribute(tag: Element, name: string): string | undefined {
  return tag.attrs.find((attribute) => attribute.name === name)?.value;
}

/** Stronger than any rule that is sure, because how strong it is cannot be said. */
const UNSURE_WEIGHT = 1_000_000;
const INLINE_WEIGHT = 2_000_000;
const IMPORTANT_WEIGHT = 10_000_000;
/**
 * How much is looked up for one email: a name on a tag counts one, a name or a declaration in a rule for it five. Only
 * an email with thousands of rules for thousands of tags uses it up; of its later tags nothing is known then.
 */
const MAX_WORK = 5_000_000;

/** The style sheets of an email. Tags must be opened and closed in the order in which they stand. */
export class Cascade {
  /** Under a name that a tag must have for the rule, or under "*". */
  private readonly rules = new Map<string, (Rule & { order: number })[]>();
  private readonly openTags: ReadonlySet<string>[] = [];
  private readonly quirks: boolean;
  private workLeft = MAX_WORK;

  constructor(sheets: readonly Sheet[], quirks: boolean) {
    this.quirks = quirks;
    let order = 0;
    for (const { css, media } of sheets) {
      for (const rule of readRules(css, media, quirks)) {
        const key = rule.names.find((name) => /^[.#]/.test(name)) ?? rule.names[0] ?? "*";
        const others = this.rules.get(key);
        const next = { ...rule, order: ++order };
        if (others) others.push(next);
        else this.rules.set(key, [next]);
      }
    }
  }

  open(tag: Element): Values {
    const names = namesOf(tag, this.quirks);
    const values = this.valuesFor(tag, names);
    this.openTags.push(names);
    return this.workLeft <= 0 || values.has(OPEN) ? NOTHING_KNOWN : values;
  }

  close(): void {
    this.openTags.pop();
  }

  /** "Important" first, then the more exact rule, then the later one. */
  private valuesFor(tag: Element, names: ReadonlySet<string>): Values {
    const winners = new Map<string, { value: string; isSure: boolean; all: string; weight: number; order: number }>();
    const offer = (declarations: ReadonlyMap<string, Declaration>, ruleWeight: number, order = 0, isSure = true) => {
      for (const [property, { value, important }] of declarations) {
        const weight = ruleWeight + (important ? IMPORTANT_WEIGHT : 0);
        const best = winners.get(property);
        const all = best ? `${best.all} ${value}` : value;
        if (!best || weight > best.weight || (weight === best.weight && order > best.order)) {
          winners.set(property, { value, isSure, all, weight, order });
        } else {
          best.all = all;
        }
      }
    };
    offer(ownStyle(tag, this.quirks), 0);
    for (const name of ["*", ...names]) {
      for (const rule of this.rules.get(name) ?? []) {
        if (this.workLeft <= 0) break;
        this.workLeft -= 5 * (1 + rule.names.length + rule.declarations.size);
        if (!rule.names.every((name) => names.has(name)) || !this.isInside(rule.around)) continue;
        offer(rule.declarations, rule.isSure ? rule.weight : UNSURE_WEIGHT, rule.order, rule.isSure);
      }
    }
    const style = attribute(tag, "style");
    if (style) offer(readStyle(style, this.quirks), INLINE_WEIGHT);
    return new Map(
      [...winners].map(([property, { value, isSure, all }]) => [property, isSure ? value : anyOf(property, all)]),
    );
  }

  /** Whether the open tags are what a selector asks for around its tag, looked up from the inside out. */
  private isInside(around: Rule["around"]): boolean {
    let step = 0;
    let at = this.openTags.length - 1;
    let further: { step: number; at: number } | null = null; // the last step that may also fit further out
    while (step < around.length) {
      if (at < 0) return false;
      const { names, direct } = around[step];
      this.workLeft -= 1 + names.length;
      const open = this.openTags[at];
      if (names.every((name) => open.has(name))) {
        if (!direct) further = { step, at };
        step++;
      } else if (direct) {
        if (!further) return false;
        ({ step, at } = further);
      }
      at--;
    }
    return true;
  }
}

const LENGTHS = new Set([...MARGINS, ...PADDINGS, ...SIZES]);

/** What is known when it is not sure which value counts, if any: of a length all that it may be, of others nothing. */
function anyOf(property: string, values: string): string {
  return LENGTHS.has(property) && !values.includes("inherit") ? `${values} auto` : UNKNOWN;
}

function namesOf(tag: Element, quirks: boolean): Set<string> {
  const names = new Set([tag.tagName]);
  const read = (name: string) => {
    const value = attribute(tag, name) ?? "";
    return quirks ? value.toLowerCase() : value;
  };
  for (const name of read("class").split(/\s+/)) if (name !== "") names.add(`.${name}`);
  if (read("id") !== "") names.add(`#${read("id")}`);
  return names;
}

// What tags and attributes say by themselves

/** No browser draws these, except by a rule. (Other mail programs show what stands in <video>, <audio> and <canvas>.) */
const NOT_DRAWN = new Set(["noembed", "noframes", "datalist", "rp"]);
/** Each device draws these in its own colours. */
const IN_OWN_COLOURS = new Set(["mark", "dialog", "button", "input", "select", "textarea"]);
const IN_OWN_SIZE = new Set(["button", "input", "select", "textarea"]);
const WITH_GROUND = new Set(["body", "table", "colgroup", "col", "thead", "tbody", "tfoot", "tr", "td", "th"]);
const WITH_SPACES = new Set(["pre", "listing", "xmp", "plaintext", "textarea"]);
/** Attributes that give a tag or its text room. */
const TAKES_ROOM = /^(width|height|border|cellpadding|cellspacing|hspace|vspace|.*margin.*)$/;

/** Weaker than any rule. */
function ownStyle(tag: Element, quirks: boolean): ReadonlyMap<string, Declaration> {
  const { tagName } = tag;
  const has = (name: string) => attribute(tag, name) !== undefined;
  const style = new Map<string, Declaration>();
  const set = (property: string, value: string | undefined) => {
    if (value !== undefined) style.set(property, { value, important: false });
  };
  if (has("hidden") || NOT_DRAWN.has(tagName) || (tagName === "dialog" && !has("open"))) set("display", "none");
  if (WITH_SPACES.has(tagName)) set("white-space", "pre");
  if (WITH_GROUND.has(tagName)) {
    set("background-color", colourIn(tag, "bgcolor"));
    if (attribute(tag, "background")) set("background-image", "url()");
  }
  const align = attribute(tag, "align")?.toLowerCase();
  if (tagName === "center" || tagName === "th") set("text-align", "center");
  if (align && tagName !== "table") set("text-align", /^(left|right|justify)$/.test(align) ? align : "center");
  const direction = attribute(tag, "dir")?.toLowerCase();
  if (direction) set("direction", /^(ltr|rtl)$/.test(direction) ? direction : UNKNOWN);
  if (tag.attrs.some(({ name, value }) => TAKES_ROOM.test(name) && /^\s*\d{4}/.test(value))) set(FAR, UNKNOWN);
  if (tagName === "body") set("color", colourIn(tag, "text"));
  if (tagName === "font") {
    set("color", colourIn(tag, "color"));
    if (/^\s*[+-]?\d/.test(attribute(tag, "size") ?? "")) set("font-size", "medium"); // seven sizes, all of them legible
  }
  // Every mail program has its own colour for links.
  if ((tagName === "a" && has("href")) || IN_OWN_COLOURS.has(tagName)) set("color", UNKNOWN);
  if (IN_OWN_COLOURS.has(tagName)) set("background-color", UNKNOWN);
  if (IN_OWN_SIZE.has(tagName)) set("font-size", "medium");
  if (IN_OWN_SIZE.has(tagName) || tagName === "table") set("text-indent", "0");
  if (tagName === "table" && quirks) {
    // Without a doctype a table starts anew, but not in a webmail, whose own page has one.
    set("color", UNKNOWN);
    set("font-size", UNKNOWN);
  }
  return style;
}

/** In an attribute any text is a colour, but only these are the one that they look like. */
function colourIn(tag: Element, name: string): string | undefined {
  const value = attribute(tag, name)
    ?.trim()
    .toLowerCase()
    .replace(/^(?=[0-9a-f]{6}$)/, "#");
  if (!value || value === "transparent") return undefined;
  return /^(#[0-9a-f]{3}|#[0-9a-f]{6}|[a-z]+)$/.test(value) && readColour(value) ? value : UNKNOWN;
}
