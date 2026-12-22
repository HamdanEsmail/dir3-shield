// Reads the text of an HTML email in the order and with the line breaks that a person sees, with the hidden text in
// its place. Comments, scripts and attributes are never text; nobody downstream gets them either.

import { type DefaultTreeAdapterTypes, defaultTreeAdapter, html as constants, parse, parseFragment } from "parse5";

import { attribute, Cascade, type Sheet } from "./cascade.ts";
import { bothWays, FAR_OUT, PAGE_STYLE, type Style, styleOf } from "./style.ts";
import { isBlank, plainLineBreaks } from "./text.ts";
import type { HiddenHow, HiddenText } from "./types.ts";

type Element = DefaultTreeAdapterTypes.Element;
type ParentNode = DefaultTreeAdapterTypes.ParentNode;

const NEVER_TEXT = new Set(["head", "script", "style", "title", "template", "noscript", "svg", "iframe", "object"]);

/** `hidden` are ranges of `text`, in order, one for all neighbouring hidden text of a block. */
export function readHtml(html: string): { text: string; hidden: HiddenText[] } {
  const document = parseWithLimit(html);
  if (document === null) return hiddenAsAWhole(sourceAsText(html));
  const quirks = defaultTreeAdapter.getDocumentMode(document) === constants.DOCUMENT_MODE.QUIRKS;
  const cascade = new Cascade(styleSheets(document), quirks);
  const page = readPage(document, cascade, PAGE_STYLE);
  return (page.hasOverlaps ? readPage(document, cascade, { ...PAGE_STYLE, hasOverlaps: true }) : page).read();
}

function readPage(document: ParentNode, cascade: Cascade, pageStyle: Style): Page {
  const page = new Page();
  const open: { node: ParentNode; next: number; style: Style }[] = [{ node: document, next: 0, style: pageStyle }];
  while (open.length > 0) {
    const inner = open[open.length - 1];
    if (inner.next === inner.node.childNodes.length) {
      open.pop();
      if (defaultTreeAdapter.isElementNode(inner.node)) {
        cascade.close();
        page.edge(inner.style, "end");
      }
      continue;
    }
    const child = inner.node.childNodes[inner.next++];
    if (defaultTreeAdapter.isTextNode(child)) {
      page.write(child.value, inner.style);
    } else if (defaultTreeAdapter.isElementNode(child)) {
      const style = styleOf(child.tagName, cascade.open(child), inner.style);
      page.hasOverlaps ||= style.overlaps;
      if (NEVER_TEXT.has(child.tagName)) {
        cascade.close();
        continue;
      }
      if (child.tagName === "br") page.lineBreak(style);
      page.edge(style, "start");
      open.push({ node: child, next: 0, style });
    }
  }
  return page;
}

class TooManyTags extends Error {}

/**
 * Tags that are left open, such as <b>, are opened again in every paragraph, so that 20 KB can grow to millions of
 * tags. The limit leaves room for every tag that a source of this length can write, and for old emails with a few
 * <font> tags left open. Beyond it the answer is null.
 */
function parseWithLimit(html: string): DefaultTreeAdapterTypes.Document | null {
  let room = 100_000 + 10 * html.length;
  const treeAdapter: typeof defaultTreeAdapter = {
    ...defaultTreeAdapter,
    createElement(tagName, namespace, attributes) {
      room -= attributes.reduce((size, { name, value }) => size + name.length + value.length, 20);
      if (room < 0) throw new TooManyTags();
      return defaultTreeAdapter.createElement(tagName, namespace, attributes);
    },
  };
  try {
    return parse(html, { treeAdapter });
  } catch (error) {
    if (error instanceof TooManyTags) return null;
    throw error;
  }
}

/** Nobody can say which part of such a source a person sees: the guard reads all of it, the assistant gets none. */
function hiddenAsAWhole(text: string): { text: string; hidden: HiddenText[] } {
  return { text, hidden: [{ range: { start: 0, end: text.length }, how: ["not_displayed"] }] };
}

/** The source itself, tags and all, with only "&amp;" and the like read: nothing in it is kept from the guard. */
function sourceAsText(html: string): string {
  const textarea = defaultTreeAdapter.createElement("textarea", constants.NS.HTML, []);
  return plainLineBreaks(sourceIn(parseFragment(textarea, html, {})));
}

/** What stands in a tag whose content is not read as HTML. */
function sourceIn({ childNodes }: ParentNode): string {
  return childNodes.map((child) => (defaultTreeAdapter.isTextNode(child) ? child.value : "")).join("");
}

/** Mail programs that run no scripts read the tags in a <noscript>, and those may change the style of any other tag. */
const WITHOUT_SCRIPTS: Sheet = { css: "* { all: unset }", media: "(scripting: none)" };

/** The style sheets that the email itself holds. */
function styleSheets(document: ParentNode): Sheet[] {
  const sheets: Sheet[] = [];
  const open: ParentNode[] = [document];
  for (let node = open.pop(); node; node = open.pop()) {
    for (const child of node.childNodes.toReversed()) if (defaultTreeAdapter.isElementNode(child)) open.push(child);
    if (!defaultTreeAdapter.isElementNode(node)) continue;
    if (node.tagName === "noscript" && sourceIn(node).includes("<")) sheets.push(WITHOUT_SCRIPTS);
    if (node.tagName !== "style" || !/^(text\/css)?$/i.test(attribute(node, "type") ?? "")) continue;
    sheets.push({ css: sourceIn(node), media: attribute(node, "media") ?? "" });
  }
  return sheets;
}

/** What is owed between the last word and the next one: line breaks, and spaces on the line that they lead to. */
class Gap {
  breaks = 0;
  spaces = "";
  /** Whether no word stands on that line yet. */
  lineIsEmpty = true;
  /** Whether it ends in a space that takes in the next one. */
  private isOpen = false;

  lineBreak(): void {
    this.newLine(Math.min(2, this.breaks + 1));
  }

  /** Where a block starts or ends. */
  edge(breaks: number): void {
    // A line with nothing but &nbsp; on it is an empty line.
    if (this.lineIsEmpty && this.spaces !== "") this.lineBreak();
    this.newLine(Math.max(this.breaks, breaks));
  }

  /** Adds a space. False at the start of a line, where none is drawn. */
  space(): boolean {
    if (this.lineIsEmpty && this.spaces === "") return false;
    if (!this.isOpen) this.spaces += " ";
    this.isOpen = true;
    return true;
  }

  fixedSpaces(count: number): void {
    this.spaces += " ".repeat(count);
    this.isOpen = false;
  }

  text(): string {
    return "\n".repeat(this.breaks) + this.spaces;
  }

  clear(): void {
    this.breaks = 0;
    this.spaces = "";
    this.isOpen = false;
  }

  private newLine(breaks: number): void {
    this.clear();
    this.breaks = breaks;
    this.lineIsEmpty = true;
  }
}

/**
 * Puts words into lines as a browser does, with the hidden ones in their place. The gap that a person sees between two
 * words stays outside of the hidden text between them. Any other gap there belongs to the hidden text, so that the
 * words stand as the person sees them once it is cut out.
 */
class Page {
  /** Whether a box in it lies over or behind the text of others. */
  hasOverlaps = false;
  private readonly pieces: string[] = [];
  private readonly hidden: HiddenText[] = [];
  private length = 0;
  /** What a person sees between the last word and the next one, */
  private readonly seen = new Gap();
  /** and what is there for hidden text alone. */
  private readonly unseen = new Gap();
  /** The hidden text that ends in the last word. */
  private run: HiddenText | null = null;
  /** How far the first line of a block reaches at most, in pixels; Infinity on its later lines. */
  private firstLine = 0;

  read(): { text: string; hidden: HiddenText[] } {
    return { text: this.pieces.join(""), hidden: this.hidden };
  }

  write(text: string, style: Style): void {
    if (style.keepsSpaces) {
      for (const [piece] of plainLineBreaks(text).matchAll(/\n|[ \t\u00A0]+|[^\n \t\u00A0]+/g)) {
        if (piece === "\n") this.lineBreak(style);
        else if (/^[ \t\u00A0]/.test(piece)) this.fixedSpaces(piece.length, style);
        else this.word(piece, style);
      }
    } else {
      for (const [piece] of text.matchAll(/[ \t\n\f\r]+|\u00A0+|[^ \t\n\f\r\u00A0]+/g)) {
        if (/^[ \t\n\f\r]/.test(piece)) this.space(style);
        else if (piece.startsWith("\u00A0")) this.fixedSpaces(piece.length, style);
        else this.word(piece, style);
      }
    }
  }

  lineBreak(style: Style): void {
    (style.whiteSpaceSeen === "none" ? this.unseen : this.seen).lineBreak();
    this.firstLine = Number.POSITIVE_INFINITY;
  }

  /** The start or the end of a tag. */
  edge({ line, edgesAreSeen }: Style, side: "start" | "end"): void {
    if (line === "inline") return;
    const gap = edgesAreSeen ? this.seen : this.unseen;
    if (line === "cell") gap.space();
    else gap.edge(line === "paragraph" ? 2 : 1);
    this.firstLine = side === "start" ? 0 : Number.POSITIVE_INFINITY;
  }

  private space(style: Style): void {
    if (style.whiteSpaceSeen !== "all" || !this.seen.space()) this.unseen.space();
  }

  private fixedSpaces(count: number, style: Style): void {
    (style.whiteSpaceSeen === "all" ? this.seen : this.unseen).fixedSpaces(count);
  }

  private word(word: string, style: Style): void {
    const how = this.waysHidden(word, style);
    if (how.length === 0) this.visibleWord(word);
    else if (!isBlank(word)) this.hiddenWord(word, how);
    else return; // hidden, and made of characters that nobody sees anyway
    this.unseen.clear();
    this.unseen.lineIsEmpty = false;
    if (style.whiteSpaceSeen === "all") this.seen.lineIsEmpty = false;
  }

  private visibleWord(word: string): void {
    if (this.run && this.seen.text() === "") {
      this.put(this.unseen.text() || " ");
      this.run.range.end = this.length;
    }
    this.run = null;
    this.putSeen();
    this.put(word);
  }

  private hiddenWord(word: string, how: HiddenHow[]): void {
    if (this.run && this.seen.breaks === 0) {
      // A space that is seen between two hidden words is still owed to the next visible one.
      this.put(this.unseen.text() || this.seen.text());
      this.run.how = bothWays(this.run.how, how);
    } else {
      const isApart = this.length === 0 || this.seen.text() !== "";
      this.putSeen();
      this.run = { range: { start: this.length, end: this.length }, how };
      this.hidden.push(this.run);
      if (!isApart) this.put(this.unseen.text() || " ");
    }
    this.put(word);
    this.run.range.end = this.length;
  }

  /** A far indent takes the first line of a block out of view, but no more of it than the indent is long. */
  private waysHidden(word: string, { hidden, lineStart, fontSize }: Style): HiddenHow[] {
    this.firstLine += (1 + word.length) * fontSize; // hardly a letter is wider than high
    return lineStart <= FAR_OUT && this.firstLine <= -lineStart ? bothWays(hidden, ["off_screen"]) : hidden;
  }

  private putSeen(): void {
    this.put(this.length === 0 ? this.seen.spaces : this.seen.text());
    this.seen.clear();
  }

  private put(text: string): void {
    this.pieces.push(text);
    this.length += text.length;
  }
}
