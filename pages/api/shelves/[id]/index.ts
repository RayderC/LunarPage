// One collection or reading list.
//   GET                                  its details and books (in order)
//   PUT { name?, description? }
//   DELETE
//   POST { add?: bookId, remove?: bookId, order?: bookId[] }   change what's on it
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../../lib/db";
import { requireUser, one } from "../../../../lib/opsApi";
import { canSeeBook } from "../../../../lib/access";
import { listBooks } from "../../../../lib/books";

export const config = { api: { bodyParser: { sizeLimit: "64kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  const id = Number(one(req.query.id));
  const shelf = db.prepare("SELECT id, kind, name, description, created_at, updated_at FROM shelves WHERE id = ? AND user_id = ?").get(id, me.id) as { id: number; kind: string } | undefined;
  if (!shelf) return res.status(404).json({ message: "Not found" });

  if (req.method === "GET") return res.json({ ...shelf, books: listBooks(me, { shelfId: id }, "title") });

  if (req.method === "PUT") {
    const { name, description } = req.body ?? {};
    if (typeof name === "string") {
      if (!name.trim()) return res.status(400).json({ message: "Give it a name" });
      db.prepare("UPDATE shelves SET name = ?, updated_at = datetime('now') WHERE id = ?").run(name.trim().slice(0, 100), id);
    }
    if (typeof description === "string") db.prepare("UPDATE shelves SET description = ?, updated_at = datetime('now') WHERE id = ?").run(description.slice(0, 2000), id);
    return res.json({ ok: true });
  }

  if (req.method === "DELETE") {
    db.prepare("DELETE FROM shelves WHERE id = ?").run(id);
    return res.json({ ok: true });
  }

  if (req.method === "POST") {
    const { add, remove, order } = req.body ?? {};
    db.transaction(() => {
      if (Number.isInteger(add) && canSeeBook(me, add)) {
        const next = (db.prepare("SELECT COALESCE(MAX(position), -1) + 1 n FROM shelf_books WHERE shelf_id = ?").get(id) as { n: number }).n;
        db.prepare("INSERT OR IGNORE INTO shelf_books (shelf_id, book_id, position) VALUES (?, ?, ?)").run(id, add, next);
      }
      if (Number.isInteger(remove)) db.prepare("DELETE FROM shelf_books WHERE shelf_id = ? AND book_id = ?").run(id, remove);
      if (Array.isArray(order)) {
        const set = db.prepare("UPDATE shelf_books SET position = ? WHERE shelf_id = ? AND book_id = ?");
        order.slice(0, 2000).forEach((b: unknown, i: number) => { if (Number.isInteger(b)) set.run(i, id, b); });
      }
      db.prepare("UPDATE shelves SET updated_at = datetime('now') WHERE id = ?").run(id);
    })();
    return res.json({ ok: true });
  }
  res.status(405).end();
}
