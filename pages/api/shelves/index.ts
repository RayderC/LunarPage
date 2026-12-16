// This person's collections (kind "collection", any order) and reading lists (kind "list", a set order).
//   GET                         all of them, with book counts and up to 4 cover ids each
//   POST { kind, name, description?, bookId? }   a new one (with a first book, if given)
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../lib/db";
import { requireUser } from "../../../lib/opsApi";
import { canSeeBook, visibleBooks } from "../../../lib/access";

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  if (req.method === "GET") {
    const w = visibleBooks(me);
    const shelves = db.prepare("SELECT id, kind, name, description, updated_at FROM shelves WHERE user_id = ? ORDER BY kind, LOWER(name)").all(me.id) as { id: number }[];
    const books = db.prepare(`SELECT sb.book_id AS id, b.cover != '' AS has_cover FROM shelf_books sb JOIN books b ON b.id = sb.book_id WHERE sb.shelf_id = ? AND ${w.sql} ORDER BY sb.position, sb.added_at`);
    return res.json(shelves.map((sh) => {
      const list = books.all(sh.id, ...w.params) as { id: number; has_cover: number }[];
      return { ...sh, count: list.length, covers: list.filter((b) => b.has_cover).slice(0, 4).map((b) => b.id) };
    }));
  }
  if (req.method === "POST") {
    const { kind, name, description, bookId } = req.body ?? {};
    if (kind !== "collection" && kind !== "list") return res.status(400).json({ message: "Bad kind" });
    const n = typeof name === "string" ? name.trim().slice(0, 100) : "";
    if (!n) return res.status(400).json({ message: "Give it a name" });
    const id = db.transaction(() => {
      const sid = Number(db.prepare("INSERT INTO shelves (user_id, kind, name, description) VALUES (?, ?, ?, ?)").run(me.id, kind, n, String(description ?? "").slice(0, 2000)).lastInsertRowid);
      if (Number.isInteger(bookId) && canSeeBook(me, bookId)) db.prepare("INSERT INTO shelf_books (shelf_id, book_id, position) VALUES (?, ?, 0)").run(sid, bookId);
      return sid;
    })();
    return res.json({ id });
  }
  res.status(405).end();
}
