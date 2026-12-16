import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { zip, tmpDir, png } from "./helpers.mjs";
import { readEpub, authorKey, displayAuthor, cleanDate, resolveHref, plainDescription } from "../lib/epub.ts";
import { parseFileName } from "../lib/library.ts";

const OPF = `<?xml version="1.0"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:title>Fourth Wing</dc:title>
    <dc:creator opf:file-as="Yarros, Rebecca">Yarros, Rebecca [Yarros, Rebecca]</dc:creator>
    <dc:description>&lt;p&gt;Enter the &lt;b&gt;brutal&lt;/b&gt; college.&lt;/p&gt;</dc:description>
    <dc:date>0101-01-01T00:00:00+00:00</dc:date>
    <dc:language>en</dc:language>
    <dc:identifier opf:scheme="ISBN">9781649374042</dc:identifier>
    <dc:subject>Fantasy</dc:subject><dc:subject>Romance</dc:subject>
    <meta name="calibre:series" content="The Empyrean"/>
    <meta name="calibre:series_index" content="1.0"/>
    <meta name="cover" content="cov"/>
  </metadata>
  <manifest>
    <item id="cov" href="images/cover.png" media-type="image/png"/>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="c1" href="text/ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="c2" href="text/ch%202.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine><itemref idref="c1"/><itemref idref="c2"/></spine>
</package>`;
const NAV = `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body>
<nav epub:type="toc"><ol><li><a href="text/ch1.xhtml">One</a></li><li><a href="text/ch%202.xhtml#x">Two</a></li></ol></nav></body></html>`;
const page = (t) => `<html xmlns="http://www.w3.org/1999/xhtml"><body><h1>${t}</h1><p>${"word ".repeat(50)}</p></body></html>`;

async function makeEpub(dir) {
  return zip(path.join(dir, "book.epub"), [
    ["mimetype", "application/epub+zip"],
    ["META-INF/container.xml", `<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`],
    ["OEBPS/content.opf", OPF],
    ["OEBPS/nav.xhtml", NAV],
    ["OEBPS/images/cover.png", png()],
    ["OEBPS/text/ch1.xhtml", page("One")],
    ["OEBPS/text/ch 2.xhtml", page("Two")],
  ]);
}

test("reads an EPUB's details, contents and cover", async () => {
  const info = await readEpub(await makeEpub(tmpDir("lp")));
  assert.equal(info.title, "Fourth Wing");
  assert.equal(info.author, "Rebecca Yarros");
  assert.equal(info.series, "The Empyrean");
  assert.equal(info.seriesIndex, 1);
  assert.equal(info.published, "");
  assert.equal(info.isbn, "9781649374042");
  assert.deepEqual(info.tags, ["Fantasy", "Romance"]);
  assert.equal(info.description, "Enter the brutal college.");
  assert.equal(info.coverHref, "OEBPS/images/cover.png");
  assert.deepEqual(info.spine.map((s) => s.href), ["OEBPS/text/ch1.xhtml", "OEBPS/text/ch 2.xhtml"]);
  assert.deepEqual(info.toc.map((t) => [t.title, t.part]), [["One", 0], ["Two", 1]]);
});

test("author names", () => {
  assert.equal(authorKey("R.F. Kuang"), authorKey("RF Kuang"));
  assert.equal(authorKey("R. F. Kuang"), authorKey("rf kuang"));
  assert.equal(authorKey("Brontë"), authorKey("Bronte"));
  assert.equal(displayAuthor("Collins, JL [Collins, JL]"), "JL Collins");
  assert.equal(displayAuthor("King, Martin Luther, Jr."), "King, Martin Luther, Jr.");
  assert.equal(displayAuthor("Andrew Rowe"), "Andrew Rowe");
});

test("dates, links and descriptions", () => {
  assert.equal(cleanDate("0101-01-01T00:00:00"), "");
  assert.equal(cleanDate("2023-05-02T07:00:00+00:00"), "2023-05-02");
  assert.equal(cleanDate("1813"), "1813");
  assert.equal(resolveHref("OEBPS/text/ch1.xhtml", "../images/a%20b.png#x"), "OEBPS/images/a b.png");
  assert.equal(resolveHref("a.xhtml", "#note"), "a.xhtml");
  assert.equal(plainDescription("plain text "), "plain text");
});

test("titles and authors from file names", () => {
  assert.deepEqual(parseFileName("/x/The Poppy War by RF Kuang.epub"), { title: "The Poppy War", author: "RF Kuang", year: "" });
  assert.deepEqual(parseFileName("How to Defeat a Demon King in Ten Easy Steps by Andrew Rowe 2025.epub"), { title: "How to Defeat a Demon King in Ten Easy Steps", author: "Andrew Rowe", year: "2025" });
  assert.deepEqual(parseFileName("Brandon Sanderson - Mistborn.epub"), { title: "Mistborn", author: "Brandon Sanderson", year: "" });
  assert.equal(parseFileName("welding_book.pdf").title, "Welding Book");
});
