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
        page.edge(inner.style.line, "end");
      }
      continue;
    }
    const child = inner.node.childNodes[inner.next++];
    if (defaultTreeAdapter.isTextNode(child)) {
      page.write(child.value, inner.style);
    } else if (defaultTreeAdapter.isElementNode(child)) {
      const style = styleOf(child.tagName, cascade.open(child), inner.style);
      page.hasOverlaps ||= style.overlaps;
      // A tag that is not displayed and holds nothing to read must not break the line around it.
      const leavesNoTrace = style.gone && !inner.style.gone && !holdsText(child);
      if (leavesNoTrace || NEVER_TEXT.has(child.tagName)) {
        cascade.close();
      } else {
        if (child.tagName === "br") page.lineBreak();
        page.edge(style.line, "start");
        open.push({ node: child, next: 0, style });
      }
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
  const { childNodes } = parseFragment(textarea, html, {});
  return plainLineBreaks(childNodes.map((node) => (defaultTreeAdapter.isTextNode(node) ? node.value : "")).join(""));
}

/** The style sheets that the email itself holds. */
function styleSheets(document: ParentNode): Sheet[] {
  const sheets: Sheet[] = [];
  const open: ParentNode[] = [document];
  for (let node = open.pop(); node; node = open.pop()) {
    for (const child of node.childNodes.toReversed()) if (defaultTreeAdapter.isElementNode(child)) open.push(child);
    if (!defaultTreeAdapter.isElementNode(node) || node.tagName !== "style") continue;
    if (!/^(text\/css)?$/i.test(attribute(node, "type") ?? "")) continue;
    const css = node.childNodes.map((child) => (defaultTreeAdapter.isTextNode(child) ? child.value : "")).join("");
    sheets.push({ css, media: attribute(node, "media") ?? "" });
  }
  return sheets;
}

function holdsText(tag: Element): boolean {
  const open: Element[] = [tag];
  for (let node = open.pop(); node; node = open.pop()) {
    for (const child of node.childNodes) {
      if (defaultTreeAdapter.isTextNode(child) && !isBlank(child.value)) return true;
      if (defaultTreeAdapter.isElementNode(child) && !NEVER_TEXT.has(child.tagName)) open.push(child);
    }
  }
  return false;
}

/** Puts words into lines as a browser does. Spaces and line breaks are owed until the next word comes. */
class Page {
  /** Whether a box in it lies over or behind the text of others. */
  hasOverlaps = false;
  private readonly pieces: string[] = [];
  private readonly hidden: HiddenText[] = [];
  private length = 0;
  /** Line breaks owed; more than none means that nothing stands on the line yet. */
  private breaks = 0;
  /** Spaces owed. */
  private gap = "";
  /** Whether the gap ends in a space that takes in the next one. */
  private gapIsOpen = false;
  /** Whether the last word was hidden and more hidden text would belong to it. */
  private inHidden = false;
  /** How far the first line of a block reaches at most, in pixels; Infinity on its later lines. */
  private firstLine = 0;

  read(): { text: string; hidden: HiddenText[] } {
    return { text: this.pieces.join(""), hidden: this.hidden };
  }

  write(text: string, style: Style): void {
    if (style.keepsSpaces) {
      for (const [piece] of plainLineBreaks(text).matchAll(/\n|[ \t\u00A0]+|[^\n \t\u00A0]+/g)) {
        if (piece === "\n") this.lineBreak();
        else if (/^[ \t\u00A0]/.test(piece)) this.fixedSpaces(piece.replaceAll("\u00A0", " "));
        else this.word(piece, style);
      }
    } else {
      for (const [piece] of text.matchAll(/[ \t\n\f\r]+|\u00A0+|[^ \t\n\f\r\u00A0]+/g)) {
        if (/^[ \t\n\f\r]/.test(piece)) this.space();
        else if (piece.startsWith("\u00A0")) this.fixedSpaces(" ".repeat(piece.length));
        else this.word(piece, style);
      }
    }
  }

  lineBreak(): void {
    this.breaks = Math.min(2, this.breaks + 1);
    this.firstLine = Number.POSITIVE_INFINITY;
    this.dropGap();
  }

  /** The start or the end of a tag. */
  edge(line: Style["line"], side: "start" | "end"): void {
    if (line === "inline") return;
    this.firstLine = side === "start" ? 0 : Number.POSITIVE_INFINITY;
    if (line === "cell") {
      this.space();
      return;
    }
    // A line with nothing but &nbsp; on it is an empty line.
    if (!this.lineHasText() && this.gap !== "") this.breaks = Math.min(2, this.breaks + 1);
    this.breaks = Math.max(this.breaks, line === "paragraph" ? 2 : 1);
    this.dropGap();
    this.inHidden = false;
  }

  private word(word: string, style: Style): void {
    const how = this.waysHidden(word, style);
    // Characters that nobody sees are no hidden text of their own.
    const isHidden = how.length > 0 && (this.inHidden || !isBlank(word));
    // Set apart, so that a hidden word never becomes part of a visible one.
    if (this.lineHasText() && this.gap === "" && isHidden !== this.inHidden) this.gap = " ";
    if (this.length > 0) this.put("\n".repeat(this.breaks));
    this.put(this.gap);
    const start = this.length;
    this.put(word);
    if (isHidden && this.inHidden) {
      const last = this.hidden[this.hidden.length - 1];
      last.range.end = this.length;
      last.how = bothWays(last.how, how);
    } else if (isHidden) {
      this.hidden.push({ range: { start, end: this.length }, how });
    }
    this.inHidden = isHidden;
    this.breaks = 0;
    this.dropGap();
  }

  /** A far indent takes the first line of a block out of view, but no more of it than the indent is long. */
  private waysHidden(word: string, { hidden, lineStart, fontSize }: Style): HiddenHow[] {
    this.firstLine += (this.gap.length + word.length) * fontSize; // hardly a letter is wider than high
    return lineStart <= FAR_OUT && this.firstLine <= -lineStart ? bothWays(hidden, ["off_screen"]) : hidden;
  }

  private lineHasText(): boolean {
    return this.length > 0 && this.breaks === 0;
  }

  private space(): void {
    if (this.gapIsOpen || (this.gap === "" && !this.lineHasText())) return;
    this.gap += " ";
    this.gapIsOpen = true;
  }

  private fixedSpaces(spaces: string): void {
    this.gap += spaces;
    this.gapIsOpen = false;
  }

  private dropGap(): void {
    this.gap = "";
    this.gapIsOpen = false;
  }

  private put(text: string): void {
    this.pieces.push(text);
    this.length += text.length;
  }
}
