import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { fixture } from "./helpers.mjs";
import { parseLibgenBooks, isBotWall } from "../lib/sources/parsers.ts";
import { rankHits } from "../lib/sources/books.ts";
import { hitUrl, parseHitUrl } from "../lib/downloads.ts";

test("reads a Library Genesis search page", () => {
  const rows = parseLibgenBooks(fs.readFileSync(fixture("lg-books.html"), "utf8"));
  assert.ok(rows.length >= 10, `only ${rows.length} rows`);
  for (const r of rows) {
    assert.match(r.md5, /^[0-9a-f]{32}$/);
    assert.ok(r.title.length > 0);
    assert.ok(r.ext.length > 0);
  }
  assert.ok(rows.some((r) => /fourth wing/i.test(r.title) && /yarros/i.test(r.author) && r.ext === "epub"));
});

test("groups copies of a book and puts the wanted language and EPUB first", () => {
  const h = (md5, ext, language, author = "Yarros, Rebecca", title = "Fourth Wing") => ({ md5, title, author, ext, language, via: "libgen" });
  const ranked = rankHits([
    h("a", "pdf", "English"), h("b", "epub", "German"), h("c", "epub", "English"), h("d", "epub", "English", "Rebecca Yarros"),
    h("e", "epub", "English", "Rebecca Yarros", "Iron Flame"),
  ], "English");
  assert.equal(ranked[0].md5, "c");
  assert.deepEqual(ranked[0].alts, ["d"]);
  assert.equal(ranked[0].author, "Rebecca Yarros");
  assert.deepEqual(ranked.map((r) => r.md5), ["c", "e", "a", "b"]);
});

test("download addresses round-trip", () => {
  const a = "0123456789abcdef0123456789abcdef", b = "fedcba9876543210fedcba9876543210";
  assert.deepEqual(parseHitUrl(hitUrl([a, b], "epub")), { md5s: [a, b], ext: "epub" });
  assert.throws(() => parseHitUrl("md5:../../etc#epub"));
  assert.equal(isBotWall("<html><title>Just a moment...</title></html>"), true);
});
