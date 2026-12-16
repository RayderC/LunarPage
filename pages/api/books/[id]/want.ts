// Want to read: PUT adds the book, DELETE takes it off.
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../../lib/db";
import { requireUser, one } from "../../../../lib/opsApi";
import { canSeeBook } from "../../../../lib/access";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  const id = Number(one(req.query.id));
  if (!Number.isInteger(id) || !canSeeBook(me, id)) return res.status(404).json({ message: "No such book" });
  if (req.method === "PUT") db.prepare("INSERT OR IGNORE INTO want_to_read (user_id, book_id) VALUES (?, ?)").run(me.id, id);
  else if (req.method === "DELETE") db.prepare("DELETE FROM want_to_read WHERE user_id = ? AND book_id = ?").run(me.id, id);
  else return res.status(405).end();
  res.json({ ok: true });
}
