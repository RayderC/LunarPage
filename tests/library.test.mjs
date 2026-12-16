// Scanning a folder, who sees what, and the Kavita import, against a fresh database in a temp folder.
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

let db, lib, booksLib, access, kavita;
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
  kavita = await import("../lib/kavita.ts");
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

test("Kavita import goes into existing accounts only", () => {
  const rayder = Number(db.prepare("INSERT INTO users (username, password, is_admin) VALUES ('rayder', '!', 1)").run().lastInsertRowid);
  const userCount = db.prepare("SELECT COUNT(*) n FROM users").get().n;
  // A small Kavita database with the tables and columns the import reads.
  const kfile = path.join(root, "kavita", "kavita.db");
  fs.mkdirSync(path.dirname(kfile), { recursive: true });
  const k = new Database(kfile);
  k.exec(`
    CREATE TABLE AspNetUsers (Id INTEGER PRIMARY KEY, UserName TEXT);
    CREATE TABLE Volume (Id INTEGER PRIMARY KEY, SeriesId INTEGER);
    CREATE TABLE Chapter (Id INTEGER PRIMARY KEY, VolumeId INTEGER, Pages INTEGER);
    CREATE TABLE MangaFile (Id INTEGER PRIMARY KEY, ChapterId INTEGER, FilePath TEXT, Pages INTEGER);
    CREATE TABLE AppUserProgresses (Id INTEGER PRIMARY KEY, AppUserId INTEGER, ChapterId INTEGER, PagesRead INTEGER, LastModified TEXT, Created TEXT, SeriesId INTEGER, VolumeId INTEGER);
    CREATE TABLE AppUserRating (Id INTEGER PRIMARY KEY, AppUserId INTEGER, SeriesId INTEGER, Rating REAL, Review TEXT, HasBeenRated INTEGER);
    CREATE TABLE AppUserWantToRead (Id INTEGER PRIMARY KEY, AppUserId INTEGER, SeriesId INTEGER);
    CREATE TABLE AppUserCollection (Id INTEGER PRIMARY KEY, Title TEXT, Summary TEXT, AppUserId INTEGER);
    CREATE TABLE AppUserCollectionSeries (CollectionsId INTEGER, ItemsId INTEGER);
    CREATE TABLE ReadingList (Id INTEGER PRIMARY KEY, Title TEXT, Summary TEXT, AppUserId INTEGER);
    CREATE TABLE ReadingListItem (Id INTEGER PRIMARY KEY, ReadingListId INTEGER, SeriesId INTEGER, ChapterId INTEGER, "Order" INTEGER);
    INSERT INTO AspNetUsers VALUES (1, 'Rayder'), (7, 'Caroline'), (9, 'Ghost');
    INSERT INTO Volume VALUES (10, 100), (20, 200), (30, 300);
    INSERT INTO Chapter VALUES (11, 10, 2), (21, 20, 2), (31, 30, 5);
    INSERT INTO MangaFile VALUES (1, 11, '/data/EBooks/RF Kuang/The Poppy War by RF Kuang.epub', 2),
                                 (2, 21, '/data/EBooks/Matt Dinniman/Dungeon Crawler Carl.epub', 2),
                                 (3, 31, '/data/EBooks/Gone/Not Here.epub', 5);
    INSERT INTO AppUserProgresses VALUES (1, 1, 11, 1, '2026-11-02 10:00:00', '2026-11-01 09:00:00', 100, 10),
                                         (2, 1, 21, 2, '2026-11-05 10:00:00', '2026-11-03 09:00:00', 200, 20),
                                         (3, 1, 31, 3, '2026-11-05 10:00:00', '2026-11-03 09:00:00', 300, 30),
                                         (4, 7, 11, 1, '2026-11-05 10:00:00', '2026-11-03 09:00:00', 100, 10);
    INSERT INTO AppUserRating VALUES (1, 1, 200, 5, 'Loved it', 1);
    INSERT INTO AppUserWantToRead VALUES (1, 1, 100);
    INSERT INTO AppUserCollection VALUES (1, 'Fantasy', '', 1);
    INSERT INTO AppUserCollectionSeries VALUES (1, 100), (1, 200);
    INSERT INTO ReadingList VALUES (1, 'Next up', 'in order', 1);
    INSERT INTO ReadingListItem VALUES (1, 1, 200, 21, 0), (2, 1, 100, 11, 1);
  `);
  k.close();

  const p = kavita.previewKavita(kfile);
  assert.equal(p.error, undefined);
  assert.equal(p.books, 3);
  assert.equal(p.matched, 2);
  assert.deepEqual(p.unmatched, ["Not Here.epub"]);
  assert.equal(p.users.find((u) => u.name === "Rayder").match, rayder);
  assert.equal(p.users.find((u) => u.name === "Ghost").match, null);

  // Only Rayder is paired; Caroline and Ghost are left out.
  const r = kavita.importKavita({ 1: rayder }, kfile);
  assert.equal(r.progress, 2);
  assert.equal(r.skipped, 1);
  assert.equal(r.ratings, 1);
  assert.equal(r.want, 1);
  assert.equal(r.collections, 1);
  assert.equal(r.lists, 1);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM users").get().n, userCount, "no accounts made");

  const poppy = db.prepare("SELECT id FROM books WHERE title = 'The Poppy War'").get().id;
  const carl = db.prepare("SELECT id FROM books WHERE title = 'Dungeon Crawler Carl'").get().id;
  const prog = (b) => db.prepare("SELECT * FROM progress WHERE user_id = ? AND book_id = ?").get(rayder, b);
  assert.equal(prog(poppy).percent, 50);
  assert.deepEqual(JSON.parse(prog(poppy).locator), { part: 1, frac: 0 });
  assert.equal(prog(carl).completed, 1);
  assert.equal(prog(carl).finished_at, "2026-11-05 10:00:00");
  const list = db.prepare("SELECT s.id FROM shelves s WHERE s.user_id = ? AND s.kind = 'list'").get(rayder).id;
  assert.deepEqual(db.prepare("SELECT book_id FROM shelf_books WHERE shelf_id = ? ORDER BY position").all(list).map((x) => x.book_id), [carl, poppy]);

  // Running it again doesn't double anything, and progress made here since is kept.
  db.prepare("UPDATE progress SET percent = 80 WHERE user_id = ? AND book_id = ?").run(rayder, poppy);
  const again = kavita.importKavita({ 1: rayder }, kfile);
  assert.equal(again.progress, 0);
  assert.equal(prog(poppy).percent, 80);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM shelves WHERE user_id = ?").get(rayder).n, 2);
  assert.ok(fs.existsSync(kfile), "Kavita's own file is left alone");
});
