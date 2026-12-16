// Dev helper: scans a folder into a throwaway database and prints what it found.
//   DATABASE_PATH=/tmp/x.db BOOKS_DIRECTORY=<dir> node --import ./tests/register.mjs scripts/try-scan.mjs
const { ensureDefaultLibrary, scanAll } = await import("../lib/library.ts");
const { default: db } = await import("../lib/db.ts");
const { listAuthors, listBooks } = await import("../lib/books.ts");
ensureDefaultLibrary();
let t = Date.now();
console.log("first scan", await scanAll(), Date.now() - t, "ms");
t = Date.now();
console.log("second scan", await scanAll(), Date.now() - t, "ms");
console.log(db.prepare("SELECT id, format, title, author, parts, words, cover != '' c, published FROM books ORDER BY id").all());
console.log(listAuthors({ id: 1, isAdmin: true }).map((a) => `${a.name} (${a.books})`).join(", "));
console.log(listBooks({ id: 1, isAdmin: true }, { author: "RF Kuang" }).map((b) => b.title));
