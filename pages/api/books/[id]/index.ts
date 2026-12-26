// One book.
//   GET     details, tags, this person's progress, rating, want-to-read, shelves, and its neighbours
//           (same series, same author)
//   PUT     (admin) edit details: title, author, series, series_index, description, publisher, published,
//           language, isbn, tags[]. Marks the book edited, so rescans keep the changes.
//   DELETE  (admin) ?file=1 also deletes the file from disk; otherwise only forgets it until the next scan
//           finds it again (so use file=1 to really get rid of it).
import fs from "fs";
import path from "path";
import type { NextApiRequest, NextApiResponse } from "next";
import db, { COVERS_DIR } from "../../../../lib/db";
import { smallName } from "../../../../lib/smallCover";
import { requireUser, one } from "../../../../lib/opsApi";
import { bookFor } from "../../../../lib/access";
import { listBooks } from "../../../../lib/books";

export const config = { api: { bodyParser: { sizeLimit: "64kb" } } };

const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : undefined);

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  const id = Number(one(req.query.id));
  const book = Number.isInteger(id) ? bookFor(me, id) : undefined;
  if (!book) return res.status(404).json({ message: "No such book" });

  if (req.method === "GET") {
    const tags = (db.prepare("SELECT tag FROM book_tags WHERE book_id = ? ORDER BY tag").all(id) as { tag: string }[]).map((t) => t.tag);
    const progress = db.prepare("SELECT locator, percent, completed, started_at, finished_at, updated_at FROM progress WHERE user_id = ? AND book_id = ?").get(me.id, id) as
      { locator: string; percent: number; completed: number } | undefined;
    const rating = db.prepare("SELECT stars, review, updated_at FROM ratings WHERE user_id = ? AND book_id = ?").get(me.id, id) ?? null;
    const want = !!db.prepare("SELECT 1 FROM want_to_read WHERE user_id = ? AND book_id = ?").get(me.id, id);
    const shelves = db.prepare("SELECT s.id, s.name, s.kind, sb.book_id IS NOT NULL AS has FROM shelves s LEFT JOIN shelf_books sb ON sb.shelf_id = s.id AND sb.book_id = ? WHERE s.user_id = ? ORDER BY s.kind, s.name").all(id, me.id);
    const seconds = (db.prepare("SELECT COALESCE(SUM(seconds), 0) n FROM reading_time WHERE user_id = ? AND book_id = ?").get(me.id, id) as { n: number }).n;
    const marks = (db.prepare("SELECT COUNT(*) n FROM marks WHERE user_id = ? AND book_id = ?").get(me.id, id) as { n: number }).n;
    // Everyone's ratings and reviews, so a household can see what the others thought.
    const reviews = db.prepare("SELECT u.username, r.stars, r.review, r.updated_at FROM ratings r JOIN users u ON u.id = r.user_id WHERE r.book_id = ? AND r.user_id != ? AND (r.stars > 0 OR r.review != '') ORDER BY r.updated_at DESC").all(id, me.id);
    const inSeries = book.series ? listBooks(me, { series: book.series }, "series", 100) : [];
    const byAuthor = book.author ? listBooks(me, { author: book.author }, "published", 40).filter((b) => b.id !== id && (!book.series || b.series.toLowerCase() !== book.series.toLowerCase())) : [];
    const { file_path, ...rest } = book;
    return res.json({
      ...rest, file_name: path.basename(file_path), tags,
      progress: progress ? { ...progress, locator: JSON.parse(progress.locator || "{}") } : null,
      rating, want, shelves, seconds, marks, reviews, inSeries, byAuthor,
    });
  }

  if (!me.isAdmin) return res.status(403).json({ message: "Admins only" });

  if (req.method === "PUT") {
    const b = req.body ?? {};
    const sets: string[] = [];
    const vals: unknown[] = [];
    const field = (key: string, col: string, max: number) => {
      const v = str(b[key], max);
      if (v !== undefined) { sets.push(`${col} = ?`); vals.push(v); }
    };
    field("title", "title", 300); field("author", "author", 200); field("series", "series", 200);
    field("description", "description", 20000); field("publisher", "publisher", 200); field("published", "published", 10);
    field("language", "language", 20); field("isbn", "isbn", 20);
    if (b.series_index !== undefined) {
      const n = b.series_index === null || b.series_index === "" ? null : Number(b.series_index);
      if (n !== null && (!Number.isFinite(n) || n < 0 || n > 100000)) return res.status(400).json({ message: "The series number isn't a number" });
      sets.push("series_index = ?"); vals.push(n);
    }
    if (typeof b.title === "string" && !b.title.trim()) return res.status(400).json({ message: "A book needs a title" });
    db.transaction(() => {
      if (sets.length) db.prepare(`UPDATE books SET ${sets.join(", ")}, edited = 1, updated_at = datetime('now') WHERE id = ?`).run(...vals, id);
      if (Array.isArray(b.tags)) {
        db.prepare("DELETE FROM book_tags WHERE book_id = ?").run(id);
        const ins = db.prepare("INSERT OR IGNORE INTO book_tags (book_id, tag) VALUES (?, ?)");
        for (const t of b.tags.slice(0, 30)) if (typeof t === "string" && t.trim()) ins.run(id, t.trim().slice(0, 40));
        db.prepare("UPDATE books SET edited = 1 WHERE id = ?").run(id);
      }
    })();
    return res.json({ ok: true });
  }

  if (req.method === "DELETE") {
    if (one(req.query.file) === "1") {
      try { fs.rmSync(book.file_path, { force: true }); } catch (e) { return res.status(500).json({ message: `Couldn't delete the file: ${(e as Error).message}` }); }
      // An author folder left empty goes too.
      const dir = path.dirname(book.file_path);
      try { if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir); } catch { /* not empty or gone */ }
    }
    if (book.cover) for (const n of [path.basename(book.cover), smallName(path.basename(book.cover))]) fs.rmSync(path.join(COVERS_DIR, n), { force: true });
    db.prepare("DELETE FROM books WHERE id = ?").run(id);
    return res.json({ ok: true });
  }

  res.status(405).end();
}
