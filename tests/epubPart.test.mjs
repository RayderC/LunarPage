import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { zip, tmpDir, png } from "./helpers.mjs";
import { renderPart, scopeCss, scopeSelector } from "../lib/epubPart.ts";

test("book styles are kept to the reading area", () => {
  assert.equal(scopeSelector("p"), ".lp-book p");
  assert.equal(scopeSelector("body"), ".lp-book .lp-body");
  assert.equal(scopeSelector("body.calibre p"), ".lp-book .lp-body.calibre p");
  assert.equal(scopeSelector("html > body h1"), ".lp-book .lp-body h1");
  assert.equal(scopeSelector(":root"), ".lp-book");
  const { css, fonts } = scopeCss(`@charset "utf-8"; @import url(x.css);
    /* comment { } */ h1, .a:not(.b, .c) { color: red; background: url(../img/bg.png) }
    @media (min-width: 10px) { body { margin: 0 } }
    @font-face { font-family: X; src: url(fonts/x.woff2) }
    @page { margin: 0 } div { position: fixed; top: 0 }`, (u) => `/R/${u}`);
  assert.match(css, /\.lp-book h1,\.lp-book \.a:not\(\.b, \.c\)\{ color: red; background: url\("\/R\/\.\.\/img\/bg\.png"\) \}/);
  assert.match(css, /@media \(min-width: 10px\)\{\.lp-book \.lp-body\{ margin: 0 \}/);
  assert.match(css, /position:static/);
  assert.doesNotMatch(css, /@import|@page|@charset|comment/);
  assert.match(fonts.join(""), /@font-face\{ font-family: X; src: url\("\/R\/fonts\/x\.woff2"\) \}/);
});

test("a part is cleaned of anything that could run, and its links and pictures point at the reader", async () => {
  const dir = tmpDir("lp-part");
  const file = await zip(path.join(dir, "b.epub"), [
    ["mimetype", "application/epub+zip"],
    ["OEBPS/text/ch1.xhtml", `<?xml version="1.0" encoding="utf-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en"><head><title>x</title>
<link rel="stylesheet" href="../css/style.css"/><style>p { text-indent: 1em }</style>
<script>alert(1)</script></head>
<body class="calibre" onload="alert(2)">
<a id="top"/><p>One &amp; two&nbsp;<b onclick="alert(3)">bold</b> <a href="ch2.xhtml#n">next</a> <a href="javascript:alert(4)">bad</a> <a href="https://example.com">web</a></p>
<img src="../img/p.png" onerror="alert(5)"/><svg><image xlink:href="../img/p.png"/><script>alert(6)</script></svg>
<iframe src="https://evil"></iframe><form action="/x"><input name="a"/></form>
<p style="position: fixed; color: red">tail</p></body></html>`],
    ["OEBPS/css/style.css", "body { margin: 5% } .x { background: url(../img/p.png) }"],
    ["OEBPS/img/p.png", png()],
  ]);
  const p = await renderPart(file, 7, "OEBPS/text/ch1.xhtml");
  assert.doesNotMatch(p.html, /<script|onload|onclick|onerror|javascript:|<iframe|<form|<input/i);
  assert.match(p.html, /<a id="top"><\/a><p>/, "self-closing anchors don't swallow the text after them");
  assert.match(p.html, /data-lp-href="OEBPS\/text\/ch2\.xhtml#n"/);
  assert.match(p.html, /data-lp-ext="https:\/\/example\.com"/);
  assert.match(p.html, /<img src="\/api\/read\/7\/res\/OEBPS\/img\/p\.png">/);
  assert.match(p.html, /<image href="\/api\/read\/7\/res\/OEBPS\/img\/p\.png">/);
  assert.match(p.html, /style="position:static; color: red"/);
  assert.equal(p.body.class, "calibre");
  assert.equal(p.body.lang, "en");
  assert.match(p.css, /\.lp-book \.lp-body\{ margin: 5% \}/);
  assert.match(p.css, /url\("\/api\/read\/7\/res\/OEBPS\/img\/p\.png"\)/);
  assert.match(p.css, /\.lp-book p\{ text-indent: 1em \}/);
  // The text the reader counts in: decoded, without the dropped parts.
  assert.equal(p.text.replace(/[ \t\r\n]+/g, " ").trim(), "One & two\u00a0bold next bad web tail");
});
