// (admin) Fill a book in from an Open Library match.
//   POST { key, coverId?, fields: ["description","published","publisher","isbn","tags","cover","title","author"] }
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../../lib/db";
import { requireAdmin, one } from "../../../../lib/opsApi";
import { saveCover } from "../../../../lib/library";
import { searchOpenLibrary, workDescription, fetchCover } from "../../../../lib/openlibrary";

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();
  if (!(await requireAdmin(req, res))) return;
  const id = Number(one(req.query.id));
  const book = db.prepare("SELECT id, title, author FROM books WHERE id = ?").get(id) as { id: number; title: string; author: string } | undefined;
  if (!book) return res.status(404).json({ message: "No such book" });
  const { key, title, author } = req.body ?? {};
  const fields = new Set<string>(Array.isArray(req.body?.fields) ? req.body.fields : []);
  if (typeof key !== "string" || !/^\/works\/OL\d+W$/.test(key)) return res.status(400).json({ message: "Pick a match" });
  try {
    const hit = (await searchOpenLibrary(String(title || book.title), String(author ?? book.author))).find((h) => h.key === key)
      ?? (await searchOpenLibrary(String(title || book.title))).find((h) => h.key === key);
    if (!hit) return res.status(404).json({ message: "That match is gone from Open Library's search" });
    const changes: string[] = [];
    const set = (col: string, v: string | null) => { if (v) { db.prepare(`UPDATE books SET ${col} = ? WHERE id = ?`).run(v, id); changes.push(col); } };
    if (fields.has("description")) set("description", await workDescription(key));
    if (fields.has("published") && hit.year) set("published", String(hit.year));
    if (fields.has("publisher")) set("publisher", hit.publisher);
    if (fields.has("isbn")) set("isbn", hit.isbn);
    if (fields.has("title")) set("title", hit.title);
    if (fields.has("author")) set("author", hit.author);
    if (fields.has("tags") && hit.subjects.length) {
      const ins = db.prepare("INSERT OR IGNORE INTO book_tags (book_id, tag) VALUES (?, ?)");
      for (const t of hit.subjects) ins.run(id, t);
      changes.push("tags");
    }
    if (fields.has("cover") && hit.coverId) { saveCover(id, await fetchCover(hit.coverId), ".jpg"); changes.push("cover"); }
    db.prepare("UPDATE books SET edited = 1, updated_at = datetime('now') WHERE id = ?").run(id);
    res.json({ ok: true, changed: changes });
  } catch (e) {
    res.status(502).json({ message: `Open Library didn't answer: ${(e as Error).message}` });
  }
}
