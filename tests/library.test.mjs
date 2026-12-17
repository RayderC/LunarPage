// Scanning a folder and who sees what, against a fresh database in a temp folder.
import { test, before } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { zip, tmpDir, png } from "./helpers.mjs";

const root = tmpDir("lp-lib");
const books = path.join(root, "EBooks");
process.env.DATABASE_PATH = path.join(root, "config", "lunarpage.db");
process.env.BOOKS_DIRECTORY = books;

const epub = (file, title, author, extra = "") => zip(file, [
  ["mimetype", "application/epub+zip"],
  ["META-INF/container.xml", `<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="c.opf"/></rootfiles></container>`],
  ["c.opf", `<package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${title}</dc:title><dc:creator>${author}</dc:creator>${extra}<meta name="cover" content="cv"/></metadata>
    <manifest><item id="cv" href="cover.png" media-type="image/png"/><item id="a" href="a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="b.xhtml" media-type="application/xhtml+xml"/></manifest>
    <spine><itemref idref="a"/><itemref idref="b"/></spine></package>`],
  ["cover.png", png()],
  ["a.xhtml", "<html xmlns='http://www.w3.org/1999/xhtml'><body><p>one two three</p></body></html>"],
  ["b.xhtml", "<html xmlns='http://www.w3.org/1999/xhtml'><body><p>four five</p></body></html>"],
]);

let db, lib, booksLib, access;
before(async () => {
  await epub(path.join(books, "RF Kuang", "The Poppy War by RF Kuang.epub"), "The Poppy War", "R.F. Kuang");
  await epub(path.join(books, "RF Kuang", "Babel.epub"), "Babel", "R. F. Kuang");
  await epub(path.join(books, "Matt Dinniman", "Dungeon Crawler Carl.epub"), "Dungeon Crawler Carl", "Matt Dinniman", `<meta name="calibre:series" content="Dungeon Crawler Carl"/><meta name="calibre:series_index" content="1"/>`);
  fs.mkdirSync(path.join(books, ".lunarpage-work"), { recursive: true });
  await epub(path.join(books, ".lunarpage-work", "half.epub"), "Half done", "Nobody");
  db = (await import("../lib/db.ts")).default;
  lib = await import("../lib/library.ts");
  booksLib = await import("../lib/books.ts");
  access = await import("../lib/access.ts");
  lib.ensureDefaultLibrary();
});

test("a scan adds the books, then finds nothing new", async () => {
  const first = await lib.scanAll();
  assert.equal(first.added, 3, JSON.stringify(first));
  assert.deepEqual(first.errors, []);
  const again = await lib.scanAll();
  assert.equal(again.added + again.updated + again.missing, 0);
  const admin = { id: 0, isAdmin: true };
  const authors = booksLib.listAuthors(admin);
  assert.equal(authors.length, 2, "the three Kuang spellings are one author");
  assert.equal(authors.find((a) => /kuang/i.test(a.name)).books, 2);
  assert.equal(booksLib.listSeries(admin)[0].name, "Dungeon Crawler Carl");
  const poppy = booksLib.listBooks(admin, { q: "poppy" });
  assert.equal(poppy.length, 1);
  assert.equal(poppy[0].has_cover, 1);
});

test("a moved file keeps its book (and everyone's progress)", async () => {
  const before = db.prepare("SELECT id FROM books WHERE title = 'Babel'").get().id;
  fs.mkdirSync(path.join(books, "Kuang"), { recursive: true });
  fs.renameSync(path.join(books, "RF Kuang", "Babel.epub"), path.join(books, "Kuang", "Babel.epub"));
  await lib.scanAll();
  const after = db.prepare("SELECT id, missing, file_path FROM books WHERE title = 'Babel'").all();
  assert.equal(after.length, 1);
  assert.equal(after[0].id, before);
  assert.equal(after[0].missing, 0);
  assert.match(after[0].file_path, /Kuang[\\/]Babel\.epub$/);
});

test("people only see the libraries they're given", () => {
  const uid = Number(db.prepare("INSERT INTO users (username, password, all_libraries) VALUES ('caroline', '!', 0)").run().lastInsertRowid);
  const viewer = { id: uid };
  assert.equal(booksLib.listBooks(viewer).length, 0);
  const libId = db.prepare("SELECT id FROM libraries").get().id;
  db.prepare("INSERT INTO user_libraries (user_id, library_id) VALUES (?, ?)").run(uid, libId);
  assert.equal(booksLib.listBooks(viewer).length, 3);
  const bookId = booksLib.listBooks(viewer)[0].id;
  assert.ok(access.canSeeBook(viewer, bookId));
});

