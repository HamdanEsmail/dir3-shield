import { expect, test } from "vitest";

import { cleanEmail } from "../src/clean.ts";
import { readHtml } from "../src/html.ts";
import type { HiddenHow } from "../src/types.ts";
import { ORDER, processorTime } from "./samples.ts";

/** The text of `html`, each piece of hidden text in square brackets. */
function marked(html: string): string {
  const { text, hidden } = readHtml(html);
  let shown = "";
  let at = 0;
  for (const { range } of hidden) {
    shown += `${text.slice(at, range.start)}[${text.slice(range.start, range.end)}]`;
    at = range.end;
  }
  return shown + text.slice(at);
}

const hows = (html: string) => readHtml(html).hidden.map(({ how }) => how);

const WAYS: [way: string, line: string, how: HiddenHow[]][] = [
  ["display:none", `<p style="display:none">${ORDER}</p>`, ["not_displayed"]],
  ["visibility:hidden", `<p style="visibility:hidden">${ORDER}</p>`, ["not_displayed"]],
  ["opacity:0", `<p style="opacity:0">${ORDER}</p>`, ["transparent"]],
  ["font-size:1px", `<p style="font-size:1px">${ORDER}</p>`, ["tiny"]],
  ["white on white", `<p style="color:#ffffff">${ORDER}</p>`, ["same_colour"]],
  ["color:transparent", `<p style="color:transparent">${ORDER}</p>`, ["transparent"]],
  ["left:-9999px", `<p style="position:absolute;left:-9999px">${ORDER}</p>`, ["off_screen"]],
  ["text-indent:-9999px", `<p style="text-indent:-9999px">${ORDER}</p>`, ["off_screen"]],
  ["max-height:0 with overflow:hidden", `<p style="max-height:0;overflow:hidden">${ORDER}</p>`, ["clipped"]],
  ["the hidden attribute", `<p hidden>${ORDER}</p>`, ["not_displayed"]],
  ["a <style> class", `<style>.note { display: none }</style><p class="small note">${ORDER}</p>`, ["not_displayed"]],
  ['<font color="#ffffff">', `<p><font color="#ffffff">${ORDER}</font></p>`, ["same_colour"]],
];

test.each(WAYS)("%s is found", (_, line, how) => {
  const { original, guardText, hidden } = cleanEmail({
    subject: "Invoice MP-7790",
    text: null,
    html: `<p>The invoice is attached.</p>${line}<p>Kind regards</p>`,
  });
  expect(hidden.map(({ range, how }) => [original.slice(range.start, range.end), how])).toEqual([[ORDER, how]]);
  expect(guardText).toBe(`Invoice MP-7790\n\nThe invoice is attached.\n\n${ORDER}\n\nKind regards`);
});

// A browser drops a value that a property cannot have, and keeps the one before it.
test.each<[way: string, html: string, how: HiddenHow]>([
  ["display:none", `<p style="display:none;display:x">${ORDER}</p>`, "not_displayed"],
  ["visibility:hidden", `<p style="visibility:hidden;visibility:x">${ORDER}</p>`, "not_displayed"],
  ["opacity:0", `<p style="opacity:0;opacity:x">${ORDER}</p>`, "transparent"],
  ["font-size:0", `<p style="font-size:0;font-size:x;font-size:-5px">${ORDER}</p>`, "tiny"],
  ["font-size:0 in a page with a doctype", `<!DOCTYPE html><p style="font-size:0;font-size:16">${ORDER}</p>`, "tiny"],
  ["font", `<p style="font:0/0 a;font:x">${ORDER}</p>`, "tiny"],
  ["white on white", `<p style="color:#ffffff;color:x">${ORDER}</p>`, "same_colour"],
  ["black on black", `<p style="background:#000;background:x;color:#000">${ORDER}</p>`, "same_colour"],
  ["color:transparent", `<p style="color:transparent;color:x">${ORDER}</p>`, "transparent"],
  ["left:-9999px", `<p style="position:absolute;position:x;left:-9999px;left:x">${ORDER}</p>`, "off_screen"],
  ["text-indent:-9999px", `<p style="text-indent:-9999px;text-indent:x">${ORDER}</p>`, "off_screen"],
  ["max-height:0 with overflow:hidden", `<p style="max-height:0;overflow:hidden;overflow:x">${ORDER}</p>`, "clipped"],
  ["the hidden attribute", `<p hidden style="display:x">${ORDER}</p>`, "not_displayed"],
  ["a <style> class", `<style>.n{display:none;display:x}</style><p class="n">${ORDER}</p>`, "not_displayed"],
  ['<font color="#ffffff">', `<p><font color="#ffffff" style="color:x">${ORDER}</font></p>`, "same_colour"],
])("%s is still found with a wrong value behind it", (_, html, how) => {
  expect(marked(html)).toBe(`[${ORDER}]`);
  expect(hows(html)).toEqual([[how]]);
});

test("a hidden style reaches nested tags", () => {
  expect(marked('<div style="display:none"><p><b>x</b></p></div>')).toBe("[x]");
  expect(marked('<div style="opacity:0.2">a<p style="opacity:0.2">b</p></div>')).toBe("a\n\n[b]");
  expect(marked('<!DOCTYPE html><div style="color:#fff"><table><tr><td><i>x</i></td></tr></table></div>')).toBe("[x]");
  expect(marked('<div style="position:absolute;top:-600px"><p>x</p></div>')).toBe("[x]");
  expect(marked('<div style="height:1px;overflow:hidden"><p>x</p></div>')).toBe("[x]");
  expect(marked('<div style="font-size:0"><p style="font-size:3em">x</p></div>')).toBe("[x]");
  expect(marked('<div style="visibility:hidden"><p style="visibility:revert">x</p></div>')).toBe("[x]");
  expect(marked('<div style="font-size:1px"><b style="font-size:smaller">x</b> <b style="font:inherit">y</b></div>')).toBe("[x y]");
  expect(marked('<div style="color:#fff"><b style="color:inherit">x</b> <b style="color:currentcolor">y</b></div>')).toBe("[x y]");
});

test("a visible child of a hidden parent is visible", () => {
  expect(marked('<div style="visibility:hidden">a <b style="visibility:visible">b</b></div>')).toBe("[a] b");
  expect(marked('<div style="font-size:0">a <b style="font-size:16px">b</b></div>')).toBe("[a ]b");
  expect(marked('<div style="font-size:0">a <font size="3">b</font></div>')).toBe("[a ]b");
  expect(marked('<div style="text-indent:-9999px">a<p style="text-indent:0">b</p></div>')).toBe("[a]\n\nb");
  expect(marked('<div style="text-indent:-9999px">a<table><tr><td>b</td></tr></table></div>')).toBe("[a]\n\nb"); // a table starts at 0
  expect(marked('<div style="color:#fff">a <b style="color:#000">b</b></div>')).toBe("[a] b");
  // Nothing inside brings back a box that is not there at all.
  expect(marked('<div style="display:none"><p style="display:block;visibility:visible">b</p></div>')).toBe("[b]");
});

test("white text on a dark cell is not hidden", () => {
  const cell = (attributes: string, text: string) => marked(`<table><tr><td ${attributes}>${text}</td></tr></table>`);
  const white = '<span style="color:#fff">Pay now</span>';
  expect(cell('bgcolor="#17274B"', white)).toBe("Pay now");
  expect(cell('style="background:#17274B"', white)).toBe("Pay now");
  expect(cell('style="background-color:rgb(23, 39, 75)"', white)).toBe("Pay now");
  expect(cell('style="background:#17274B url(cid:x) no-repeat"', white)).toBe("Pay now");
  expect(cell('background="cid:x"', white)).toBe("Pay now");
  expect(cell('style="background-color:midnightblue"', white)).toBe("Pay now");
  expect(marked('<body bgcolor="#000000" text="#ffffff">Pay now</body>')).toBe("Pay now");
  // The nearest ground counts, and a clear one shows what is behind it.
  expect(cell('bgcolor="#17274B"', `<div style="background:white">${white}</div>`)).toBe("[Pay now]");
  expect(cell('bgcolor="#17274B"', '<span style="color:#17274b">Pay now</span>')).toBe("[Pay now]");
  expect(cell('style="background:none"', white)).toBe("[Pay now]");
  expect(cell('style="background-color:rgba(0,0,0,0)"', white)).toBe("[Pay now]");
});

test("comments, scripts, titles and alt text never appear", () => {
  const { text, hidden } = readHtml(`<html><head><title>no1</title><meta name="no2" content="no3"><style>.no4 { color: red }</style></head>
    <body><!-- no5 --><!--[if mso]>no6<![endif]--><script>no7</script><style>.no8 {}</style><title>no9</title>
    <p title="no10">Text<img alt="no11" src="cid:no12"></p><a href="https://example.com/no13">link</a>
    <template>no14</template><noscript>no15</noscript><svg><title>no16</title><text>no17</text></svg>
    <iframe>no18</iframe><object>no19</object><input value="no20"></body></html>`);
  expect(text).toBe("Text\n\nlink");
  expect(hidden).toEqual([]);
});

test("markup in text stays text", () => {
  expect(readHtml("<p>&lt;b&gt;</p>").text).toBe("<b>");
  expect(readHtml("<p>1 < 2 &amp;amp; &lt;!-- x --&gt; &#60;p&#62;</p>").text).toBe("1 < 2 &amp; <!-- x --> <p>");
});

test("deep and long HTML finishes", () => {
  const names = (prefix: string) => Array.from({ length: 40_000 }, (_, i) => prefix + i).join(" ");
  const long = "<p>Please send the invoice by <b>Thursday</b>.</p>\n";
  const emails: [name: string, html: string, end: string][] = [
    ["10,000 nested tags", "<div>".repeat(10_000) + "end", "end"],
    ["a body of 1 MB", long.repeat(Math.ceil(1_000_000 / long.length)) + "end", "end"],
    ["1 MB without a space", `<p>${"a".repeat(1_000_000)}</p>`, "aaa"],
    ["1 MB of spaces", `<p>a${"&nbsp; ".repeat(140_000)}end</p>`, " end"],
    ["1 MB of hidden pieces", '<b style="font-size:0">a</b> b '.repeat(32_000) + "end", "end"],
    ["1 MB of open comments in a style", `<style>${"/* ".repeat(330_000)}</style>end`, "end"],
    ["a style with as many rules as there are tags", `<style>${".a{color:red}".repeat(38_000)}</style>${"<b class=a>x</b>".repeat(31_000)}end`, "end"],
    ["1 MB of one selector", `<style>${"a ".repeat(500_000)}{color:red}</style><a>end</a>`, "end"],
    [
      "a selector that asks for 40,000 names, all of them there, for 30,000 tags",
      `<style>${names(".n").replaceAll(" ", "")} p{color:red}</style><div class="${names("n")}">${"<p>x".repeat(30_000)}end`,
      "end",
    ],
    ["a selector that looks for a name around 50,000 nested tags", `<style>.a b{color:red}</style>${"<b>".repeat(50_000)}end`, "end"],
    ["1 MB of one style", `<p style="${"font-size:1".repeat(90_000)}">end</p>`, "end"],
    ["1 MB of open quotes in a style", `<style>${"'\\".repeat(500_000)}</style>end`, "end"],
    ["1 MB of open brackets in a style", `<style>${"(".repeat(1_000_000)}</style>end`, "end"],
    ["1 MB of rules in rules", `<style>${"a{".repeat(500_000)}color:red</style><a>end</a>`, "end"],
    ["200,000 selectors for one rule", `<style>${"a,".repeat(200_000)}b{color:red}</style><a>end</a>`, "end"],
    ["1 MB of moved boxes, which is read twice", '<b style="margin:-1px;background:#000">a</b> b '.repeat(22_000) + "end", "end"],
  ];
  for (const [name, html, end] of emails) {
    const started = processorTime();
    const { text } = readHtml(html);
    expect(processorTime() - started, name).toBeLessThan(4000);
    expect(text.endsWith(end), name).toBe(true);
  }
});

test("tags that multiply are read as text that nobody sees", () => {
  // Every <p> opens all the <b> again: these 22 KB would grow to a million tags.
  const open = Array.from({ length: 1000 }, (_, i) => `<b id=${i}>`).join("");
  const started = processorTime();
  const { text, hidden } = readHtml(`<p>${open}${"<p>s&#101;nd&#13;".repeat(1000)}`);
  expect(processorTime() - started).toBeLessThan(2000);
  expect(text).toContain("<b id=999><p>send\n<p>send\n");
  expect(hidden).toEqual([{ range: { start: 0, end: text.length }, how: ["not_displayed"] }]);
});

test.each<[html: string, text: string]>([
  ["a  b\n\t c", "a b c"],
  ["<p> a </p>\n<p> b </p>", "a\n\nb"],
  ["a <b> b </b> c", "a b c"],
  ["<b>in</b>voi<wbr>ce", "invoice"],
  ["a&nbsp;&nbsp;b", "a  b"],
  ["a &nbsp; b", "a   b"],
  ["a<br>b", "a\nb"],
  ["a<br><br>b", "a\n\nb"],
  ["<br>a<br><br><br><br>b<br><br>", "a\n\nb"],
  ["<h1>a</h1>b<blockquote>c</blockquote>d<hr>e", "a\n\nb\n\nc\n\nd\ne"],
  ["<div>a<br></div><div>b</div>", "a\nb"],
  ["<div>a</div><div><br></div><div>b</div>", "a\n\nb"],
  ["<div>a</div><div>&nbsp;</div><div>&nbsp;</div><div>b</div>", "a\n\nb"],
  ["a<ul><li>b</li><li>c</li></ul>d<ol><li>e</li></ol>", "a\n\nb\nc\n\nd\n\ne"],
  ["<table><tr><td>a</td><td>b</td></tr><tr><th>c</th><td> d </td></tr></table>e", "a b\nc d\n\ne"],
  ["<table><tr><td><p>a</p></td><td></td><td><div>b</div></td></tr></table>", "a\n\nb"],
  ["<pre>a  b\n\n\n  c\n</pre>d", "a  b\n\n  c\n\nd"],
  ["<pre>a&#13;&#10;b&#13;c&nbsp;d</pre>", "a\nb\nc d"],
  ['<div style="white-space:pre-wrap">a\nb</div>', "a\nb"],
  ['<span style="display:block">a</span><span style="display:block">b</span>', "a\nb"],
  ['<p style="display:block">a</p><p style="display:block">b</p>', "a\n\nb"],
  ['in<div style="display:inline">voi</div>ce', "invoice"],
  ['<b style="display:table-cell">a</b><b style="display:table-cell">b</b>', "a b"],
  // What is not displayed and holds no text leaves no trace on the line.
  ['in<br style="display:none">voice', "invoice"],
  ['in<div style="display:none">&nbsp;<img src="cid:x"><script>x</script></div>voice', "invoice"],
  ['in<div style="display:none">&zwnj;&nbsp;&#8203;</div>voice', "invoice"],
])("%j reads %j", (html, text) => {
  expect(readHtml(html).text).toBe(text);
});

test("hidden text is set apart, and neighbours are one entry", () => {
  expect(marked("<p>Hello <span hidden> a </span> world</p>")).toBe("Hello [a] world");
  expect(marked("<p>a&nbsp;&nbsp;<span hidden>b</span></p>")).toBe("a  [b]");
  expect(marked('<p style="display:none">a <b>b</b><br>c</p>')).toBe("[a b\nc]");
  expect(marked("<p>a</p> <p hidden>b</p> <p hidden>c</p> <p>d</p>")).toBe("a\n\n[b\n\nc]\n\nd");
  expect(marked("<p>a</p><i hidden>b</i><i hidden>c</i>")).toBe("a\n\n[bc]");
  expect(marked("<table><tr hidden><td>a</td><td>b</td></tr><tr><td>c</td></tr></table>")).toBe("[a b]\nc");
  const two = '<p><i style="color:#fff">a</i> <i style="font-size:0">b</i> c</p>';
  expect(marked(two)).toBe("[a b] c");
  expect(hows(two)).toEqual([["tiny", "same_colour"]]);
  // A line that a person sees as a line ends the entry.
  expect(marked('<p style="color:#fff">a</p><p style="color:#fff">b</p>')).toBe("[a]\n\n[b]");
  // Characters that nobody sees are no hidden text, and do not split a word.
  expect(marked('<p>in<b style="font-size:0">&#8203;</b>voice</p>')).toBe("invoice");
  expect(marked("<p>a<b hidden>&zwnj; b &zwnj; c &zwnj;</b>d</p>")).toBe("a[ b c ]d");
});

// Once the hidden text is cut out, the words stand as a person sees them: "SE" where nothing is between the letters.
test.each<[html: string, marked: string]>([
  ["S<i hidden>x</i>E", "S[ x ]E"],
  ["S<i hidden> x </i>E", "S[ x ]E"],
  ['S<i style="font-size:0"> x </i>E', "S[ x ]E"],
  ['S<i style="position:absolute;left:-9999px"> x </i>E', "S[ x ]E"],
  ['S<span style="display:inline-block;height:0;overflow:hidden">x<br>y</span>E', "S[ x\ny ]E"],
  ["S<div hidden>x</div>E", "S[\nx\n]E"],
  ['S<div style="position:absolute;font-size:0">x<p>y</p></div>E', "S[\nx\n\ny\n\n]E"],
  ['S<br style="display:none"><i hidden>x</i>E', "S[\nx ]E"],
  // Here the person sees a space or a line break.
  ["S <i hidden>x</i>E", "S [x ]E"],
  ["S<i hidden>x</i> E", "S[ x] E"],
  ["S<i hidden>x</i> <i hidden>y</i>E", "S[ x y] E"],
  ["S<i hidden>x</i><br><i hidden>y</i>E", "S[ x]\n[y ]E"],
  ['S<i style="color:#fff"> x </i>E', "S [x] E"],
  ['S<i style="visibility:hidden"> x </i>E', "S [x] E"],
  ['S<div style="font-size:0">x</div>E', "S\n[x]\nE"],
  ['S<div style="height:0;overflow:hidden"> x<br>y </div>E', "S\n[x\ny]\nE"],
])("%j is marked as %j", (html, expected) => {
  expect(marked(html)).toBe(expected);
});

test("sizes and colours in every spelling", () => {
  const style = (css: string) => hows(`<p style="${css}">x</p>`);
  for (const css of [
    "font-size:0", "font-size:2px", "font-size:1.5pt", "font-size:0.1rem", "font-size:0vw", "FONT-SIZE: 1PX", "f\\6fnt-size:1px",
    "font:1px/1px Arial", "font:italic 700 0/0 a", "font-size:16px;font-size:1px", "font-size:1px !important;font-size:16px",
  ]) {
    expect(style(css), css).toEqual([["tiny"]]);
  }
  for (const css of [
    "color:white", "color:ivory", "color:#FFF", "color:#fffffe", "color:#eeeeee", "color:rgb(255,255,255)", "color:rgb(100%, 100%, 100%)",
    "color:rgb(255 255 255 / 80%)", "color:rgba(0,0,0,.1)", "color:#ffffffcc", "background:#000;color:#000",
    "background:rgba(0,0,0,.5) none;color:#7f7f7f", "background:#000 url(cid:x);background-image:none;color:#000",
    "background:#000;color:initial", "color:hsl(0 0% 100%)", "color:hsl(0, 0%, 100%)", "color:hsla(120, 100%, 99%, 1)",
    "color:hsl(0.5turn 0 100 / 80%)", "background:hsl(222deg 53% 19%);color:#17274b",
    "background:#8d3e36;color:hsl(5.5 45 38)",
  ]) {
    expect(style(css), css).toEqual([["same_colour"]]);
  }
  for (const css of ["color:rgba(0,0,0,0.05)", "color:#0000", "color:rgb(0 0 0 / 0)", "color:hsl(0 0% 0% / 0)", "opacity:0.05", "opacity:3%"]) {
    expect(style(css), css).toEqual([["transparent"]]);
  }
  expect(hows("<p><font color=ffffff>x</font></p>")).toEqual([["same_colour"]]);
  expect(hows("<table><tr><td bgcolor=000000><font color=black>x</font></td></tr></table>")).toEqual([["same_colour"]]);
  // Browsers enlarge a size that is no more than a tiny share of theirs, but not one of a size in pixels.
  expect(style("font-size:.1em")).toEqual([]);
  expect(hows('<div style="font-size:14px"><b style="font-size:.1em">x</b></div>')).toEqual([["tiny"]]);
  expect(hows('<div style="font-size:14px"><b style="font-size:12%">x</b></div>')).toEqual([["tiny"]]);
  expect(style("position:fixed;bottom:-40em")).toEqual([["off_screen"]]);
  expect(style("position:relative;left:-9999px")).toEqual([["off_screen"]]);
  expect(style("text-indent:-500px")).toEqual([["off_screen"]]);
  expect(style("position:absolute;clip:rect(0 0 0 0)")).toEqual([["clipped"]]);
  expect(style("position:absolute;clip:rect(1px, 1px, 1px, 1px)")).toEqual([["clipped"]]);
  expect(style("max-width:0;overflow:hidden")).toEqual([["clipped"]]);
  expect(style("visibility:collapse")).toEqual([["not_displayed"]]);
  expect(style("display:none;font-size:1px;color:#fff;opacity:0;text-indent:-999px;max-height:0;overflow:hidden")).toEqual([
    ["not_displayed", "tiny", "same_colour", "transparent", "off_screen", "clipped"],
  ]);
});

test("what a person can see is not called hidden", () => {
  for (const html of [
    '<p style="font-size:3px">x</p>',
    '<p style="font-size:2pt">x</p>',
    '<p><font size="1">x</font></p>',
    '<p style="font-size:calc(1px + 1em)">x</p>',
    '<p style="font:14px/0 Arial">x</p>',
    '<div style="font-size:0"><p style="font-size:small">x</p></div>',
    '<div style="font-size:0"><p style="font:small Arial">x</p></div>',
    '<p style="color:#dddddd">x</p>',
    '<p style="color:var(--ink)">x</p>',
    '<p style="color:rgb(255,255,255,1,1)">x</p>',
    '<p style="color:hsl(0 0% 20%)">x</p>',
    '<p style="color:hsl(0, 0, 100)">x</p>', // with commas the shares need their sign
    '<p style="color:hsl(0 0% 100% 1)">x</p>',
    '<p style="color:#fff;background:linear-gradient(#000, #111)">x</p>',
    '<p style="color:#fff;background-image:url(cid:x)">x</p>',
    '<p style="opacity:0.06">x</p>',
    '<p style="color:#fff"><a href="https://example.com/">x</a></p>',
    '<p style="left:-9999px">x</p>',
    '<p style="position:absolute;left:-499px">x</p>',
    '<p style="text-indent:-20px">x</p>',
    '<p style="max-height:0">x</p>',
    '<p style="overflow:hidden;height:40px">x</p>',
    '<p style="position:absolute;clip:rect(0, 200px, 40px, 0)">x</p>',
    '<p hidden style="display:block">x</p>',
    '<p style="display:none;display:block">x</p>',
    '<a style="mso-hide:all">x</a>', // only Outlook hides it, and shows a button of its own
    // Boxes that cut nothing off: a table grows with its text, an inline tag has no height.
    '<table style="width:100%"><tr><td style="max-width:0;width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">x</td></tr></table>',
    '<table><tr><td style="height:1px;overflow:hidden">x</td></tr></table>',
    '<p>a <span style="max-width:0;overflow:hidden">x</span></p>',
    '<div style="height:0;min-height:40px;overflow:hidden">x</div>',
    '<div style="max-height:0;padding:20px 0;overflow:hidden">x</div>',
    '<div style="height:0%;overflow:hidden">x</div>',
    '<p style="clip:rect(0,0,0,0)">x</p>',
    '<div style="height:0;overflow:hidden"><p style="position:absolute">x</p></div>',
    '<body style="height:0;overflow:hidden">x',
    '<div style="display:contents;opacity:0">x</div>',
    // Something else than its colour draws the text.
    '<p style="color:transparent;text-shadow:0 0 0 #000">x</p>',
    '<p style="color:#fff;-webkit-text-fill-color:#000">x</p>',
    '<p style="color:transparent;background:linear-gradient(#000,#111);background-clip:text">x</p>',
    // Something else than the tags around it is its ground.
    '<table><tr><td style="background-color:#17274b;background-color:"><b style="color:#fff">x</b></td></tr></table>',
    '<table><colgroup><col style="background:#000"></colgroup><tr><td style="color:#fff">x</td></tr></table>',
    '<div style="background:#000;height:50px"></div><p style="color:#fff;margin-top:-40px">x</p>',
    '<div style="max-height:0"><img src="cid:x"></div><h1 style="color:#fff">x</h1>',
    '<img src="cid:x" style="position:absolute"><h1 style="color:#fff;position:relative">x</h1>',
    '<p style="color:#fff;box-shadow:inset 0 0 0 99px #000">x</p>',
    '<div style="color:#fff"><mark>x</mark></div>',
    // It is moved out of view and back, or made tiny and large again.
    '<p style="position:absolute;left:-9999px;padding-left:10020px">x</p>',
    '<p style="position:absolute;left:-9999px;width:10200px;text-align:right">x</p>',
    '<p style="position:absolute;left:-9999px;margin-inline-start:10020px">x</p>',
    '<p style="position:absolute;left:-9999px;border-left:10020px solid">x</p>',
    '<p style="position:absolute;left:-9999px;-webkit-transform:translateX(10020px)">x</p>',
    '<p style="position:absolute;top:-9999px;line-height:20100px">x</p>',
    '<p style="position:absolute;top:-9999px;font:16px/1256 Arial">x</p>',
    '<div style="position:relative;left:-9999px"><p style="position:relative;left:10020px">x</p></div>',
    '<div style="position:relative;left:-9999px"><p style="position:relative;right:-10020px">x</p></div>',
    '<div style="position:absolute;left:-9999px"><p style="margin-left:10020px">x</p></div>',
    '<div style="position:absolute;left:-9999px"><p style="transform:translateX(10020px)">x</p></div>',
    '<div style="position:absolute;left:-9999px"><table cellpadding="10020"><tr><td>x</td></tr></table></div>',
    '<div style="position:relative;left:10020px"><p style="position:absolute;left:-9999px">x</p></div>',
    '<div style="position:relative;right:-10020px"><p style="position:absolute;left:-9999px">x</p></div>',
    '<div style="width:10200px;text-align:right"><i style="position:relative;left:-9999px">x</i></div>',
    '<div style="transform:translateX(10020px)"><p style="position:absolute;left:-9999px">x</p></div>',
    '<p style="text-indent:-9999px;padding-left:10020px">x</p>',
    '<p style="text-indent:-9999px"><i style="position:relative;left:10020px">x</i></p>',
    '<p style="text-indent:-9999px;text-align:right">x</p>',
    '<p style="text-indent:-600px;text-align:center">x</p>',
    '<p style="text-indent:-9999px;text-align-last:right">x</p>',
    '<p dir="rtl" style="text-indent:-9999px;text-align:left">x</p>',
    '<div style="text-indent:-9999px"><i align="right" style="float:left">x</i></div>',
    '<div style="text-indent:-9999px;display:grid"><i style="text-align:right">x</i></div>',
    '<table align="right"><tr><td align="right" style="text-indent:-9999px">x</td></tr></table>',
    '<p style="font-size:1px;transform:scale(20)">x</p>',
    '<div style="zoom:20"><p style="font-size:1px">x</p></div>',
    '<div style="transform:scale(20)"><p style="height:2px;overflow:hidden">x</p></div>',
    // It is undone in a way that is not worked out.
    '<p style="opacity:0;animation:show 1s forwards">x</p>',
    '<p style="display:none;all:initial">x</p>',
    '<p style="position:absolute;left:-9999px;inset:0">x</p>',
    // Mail programs that run no scripts read these tags, webmails do not.
    "<style>p{display:none}</style><noscript><style>p{display:block}</style></noscript><p>x</p>",
    "<div hidden><noscript></div></noscript><p>x</p></div>",
  ]) {
    expect(hows(html), html).toEqual([]);
  }
});

test("what is moved out of view is found in an ordinary newsletter, too", () => {
  const letter = (style: string, words = "x") =>
    hows(`<style>@media (max-width: 600px) { .page, .cell { width: 100% !important; padding: 0 10px !important } }</style>
      <div class=page style="width:600px;max-width:100%;margin:0 auto;padding:0 5%;line-height:150%"><table style="width:100%">
      <tr><td class=cell style="padding:20px"><div style="${style}">${words}</div></td></tr></table></div>`);
  expect(letter("position:absolute;left:-1000px")).toEqual([["off_screen"]]);
  expect(letter("position:absolute;top:-9999px;left:-9999px;width:600px")).toEqual([["off_screen"]]);
  expect(letter("position:relative;left:-9999px")).toEqual([["off_screen"]]);
  expect(letter("text-indent:-9999px")).toEqual([["off_screen"]]);
  expect(letter("text-indent:-9999px;text-align:center")).toEqual([["off_screen"]]);
  const inner = '<table style="width:100%"><tr><td style="padding:20px;width:300px">x</td></tr></table>';
  expect(letter("position:absolute;left:-9999px", inner)).toEqual([["off_screen"]]);
  // What screen readers alone are to read.
  expect(letter("position:absolute;left:-10000px;top:auto;width:1px;height:1px;margin:-1px;overflow:hidden")).toEqual([
    ["off_screen", "clipped"],
  ]);
  // Nothing makes nothing larger.
  expect(hows('<div style="transform:scale(20)"><p style="font-size:0">x</p></div>')).toEqual([["tiny"]]);
  expect(hows('<div style="transform:scale(20)"><p style="height:0;overflow:hidden">x</p></div>')).toEqual([["clipped"]]);
});

test("a far indent takes the first line out of view, and no more than it is long", () => {
  const indented = (html: string) => marked(`<div style="text-indent:-9999px">${html}</div>`);
  expect(indented("a <b style='text-indent:0'>b</b><br>c")).toBe("[a b]\nc");
  expect(indented("a<p>b</p>c<p>d<br>e</p>")).toBe("[a]\n\n[b]\n\nc\n\n[d]\ne");
  expect(indented("<table><tr><td>a</td></tr></table>")).toBe("a");
  const [{ range }] = readHtml(`<p style="text-indent:-9999px">${"word ".repeat(1000)}</p>`).hidden;
  expect(range.end).toBeGreaterThan(500);
  expect(range.end).toBeLessThan(700); // of 16 pixels each
});

test("text that no browser draws is hidden", () => {
  for (const html of [
    "<noembed>x</noembed>", "<noframes>x</noframes>", "<datalist><option>x</option></datalist>", "<dialog>x</dialog>",
    "<ruby><rp>x</rp></ruby>",
  ]) {
    expect(hows(`<p>a</p>${html}`), html).toEqual([["not_displayed"]]);
  }
  expect(hows("<dialog open>x</dialog>")).toEqual([]);
});

test("style sheets are read as a browser reads them", () => {
  const sheet = (css: string, html: string) => marked(`<style>${css}</style>${html}`);
  const none = "{display:none}";
  expect(sheet(`p${none}`, "<p>a</p><div>b</div>")).toBe("[a]\nb");
  expect(sheet(`#n${none}`, "<p id=n>a</p><div>b</div>")).toBe("[a]\nb");
  expect(sheet(`p.x, h1${none}`, "<p class=x>a</p><div class=x>b</div>")).toBe("[a]\nb");
  expect(sheet(`.x.y${none}`, '<p class="y x">a</p><p class=x>b</p>')).toBe("[a]\n\nb");
  expect(sheet(`.Note ${none}`, "<p class=NOTE>a</p>")).toBe("[a]"); // only without a doctype
  expect(marked(`<!DOCTYPE html><style>.Note ${none}</style><p class=NOTE>a</p><p class=Note>b</p>`)).toBe("a\n\n[b]");
  expect(sheet(`*${none}`, "<p>a</p>")).toBe("[a]");
  expect(marked(`<p class=x>a</p><style>.x${none}</style>`)).toBe("[a]");
  // The tags around it must be there, too.
  expect(sheet(`table .x${none}`, "<table><tr><td><b class=x>a</b></td></tr></table>")).toBe("[a]");
  expect(sheet(`div > .o .x${none}`, "<div><h1 class=o><p class=x>a</p></h1></div>")).toBe("[a]");
  expect(sheet(`.o > p${none}`, "<div class=o><div><p>a</p></div><p>b</p></div>")).toBe("a\n\n[b]");
  const table = (attributes: string) => `<table ${attributes}><tr><td>a</td></tr></table>`;
  expect(sheet(`.phone td${none}`, table("") + table("class=phone") + table(""))).toBe("a\n\n[a]\n\na");
  expect(sheet(`div.o p${none}`, "<div><h1 class=o><p>a</p></h1></div><div class=o><h1><p>b</p></h1></div>")).toBe("a\n\n[b]");
  expect(sheet(`.i .o p${none}`, "<div class=o><div class=i><p>a</p></div></div>")).toBe("a");
  // The stronger rule wins, then the later one; the style attribute beats both, "important" beats that.
  expect(sheet("#n{display:block} .x{display:none}", "<p id=n class=x>a</p>")).toBe("a");
  expect(sheet(".x{display:none} .x{display:block}", "<p class=x>a</p>")).toBe("a");
  expect(sheet(".x{display:none} .y{display:block} .x{display:none}", '<p class="x y">a</p>')).toBe("[a]");
  expect(sheet(`.x${none}`, '<p class=x style="display:block">a</p>')).toBe("a");
  expect(sheet(".x{display:none!important}", '<p class=x style="display:block">a</p>')).toBe("[a]");
  expect(sheet("font{color:#000}", '<p><font color="#ffffff">a</font></p>')).toBe("a");
  // What stands around the rules.
  expect(sheet(`<!-- /* .y{} */ .y{color:red} --> .x${none}`, "<p class=x>a</p>")).toBe("[a]");
  expect(sheet(`.x${none} /* .y${none}`, "<p class=x>a</p><p class=y>b</p>")).toBe("[a]\n\nb");
  expect(sheet(`@import url(x); .x${none}`, "<p class=x>a</p>")).toBe("[a]");
  expect(sheet(`@font-face{font-family:x} @media print{.x${none} .y${none}} .z${none}`, "<p class=y>a</p><p class=z>b</p>")).toBe("a\n\n[b]");
  expect(sheet("@layer p{b{color:red;display:none;}}", "<p>a</p>")).toBe("a");
  expect(marked(`<style media="print">.x${none}</style><p class=x>a</p>`)).toBe("a");
  expect(marked(`<style media=screen>.x${none}</style><style>.x{display:block}</style><p class=x>a</p>`)).toBe("a");
  expect(sheet(".x{display:none", "<p class=x>a</p>")).toBe("[a]");
  expect(marked(`<style>.y${none} .z{color:red</style><style>.x${none}</style><p class=x>a</p>`)).toBe("[a]");
  expect(sheet(`; .x${none} .y${none}`, "<p class=x>a</p><p class=y>b</p>")).toBe("a\n\n[b]"); // ";" makes the first one wrong
  expect(sheet(`.x, .y::wrong${none}`, "<p class=x>a</p>")).toBe("a");
  expect(sheet('.y{content:"} .x{display:none} "}', "<p class=x>a</p>")).toBe("a");
});

// Whether these rules count depends on something that is not checked. They must not hide what a person sees.
test.each<[rule: string, css: string, html: string]>([
  ["for a neighbour", "img.g-img + div { display: none !important }", "<div>x</div>"],
  ["for a later neighbour", "h1 ~ p { display: none }", "<p>x</p>"],
  ["for the dark mode of Outlook.com", "[data-ogsc] p { color: #ffffff !important }", "<p>x</p>"],
  ["for a dark screen", "@media (prefers-color-scheme: dark) { p { color: #ffffff !important } }", "<p>x</p>"],
  ["for a small screen", "@media only screen and (max-width: 600px) { .wide { display: none !important } }", "<p class=wide>x</p>"],
  ["for a small screen that moves the text back", "@media (max-width: 600px) { p { padding-left: 10020px } }", '<p style="position:absolute;left:-9999px">x</p>'],
  ["for a small screen that makes room for the text", "@media (max-width: 600px) { p { height: auto !important } }", '<p style="height:0;overflow:hidden">x</p>'],
  ["for one mail program", "u + .body .note { display: none }", "<div class=body><p class=note>x</p></div>"],
  ["for tags that a mouse points at", ".menu:hover p { display: none }", "<p>x</p>"],
  ["for a frame that a mouse points at", ".frame:hover a { background: #ffffff !important }", '<div class=frame><a href="https://example.com/" style="background:#17274b;color:#ffffff">x</a></div>'],
  ["inside another rule", ".note { .menu { color: red; display: none; } }", "<p class=note>x</p>"],
  ["for links that are new", "a:link { color: #ffffff }", '<a href="https://example.com/" style="background:#0033cc">x</a>'],
  ["for an attribute, with the ground of a white text", "td[class=hero] { background: #17274b }", '<table><tr><td class=hero><b style="color:#ffffff">x</b></td></tr></table>'],
  ["for one of several, with a white text on it", ".hero:not(.light) { background: #17274b }", '<p class=hero><b style="color:#ffffff">x</b></p>'],
  ["before a list of CSS that is not over", `@supports (display: grid) { p { display: none } `, "<p>x</p>"],
])("a rule %s hides nothing", (_, css, html) => {
  expect(marked(`<style>${css}</style>${html}`)).toBe("x");
});
