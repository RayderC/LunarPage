// This person's stars (1–5, 0 for none) and review.  PUT { stars, review }
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../../lib/db";
import { requireUser, one } from "../../../../lib/opsApi";
import { canSeeBook } from "../../../../lib/access";

export const config = { api: { bodyParser: { sizeLimit: "32kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "PUT") return res.status(405).end();
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  const id = Number(one(req.query.id));
  if (!Number.isInteger(id) || !canSeeBook(me, id)) return res.status(404).json({ message: "No such book" });
  const stars = Number(req.body?.stars ?? 0);
  const review = typeof req.body?.review === "string" ? req.body.review.trim().slice(0, 10000) : "";
  if (!Number.isInteger(stars) || stars < 0 || stars > 5) return res.status(400).json({ message: "Stars go from 1 to 5" });
  if (!stars && !review) db.prepare("DELETE FROM ratings WHERE user_id = ? AND book_id = ?").run(me.id, id);
  else db.prepare(`INSERT INTO ratings (user_id, book_id, stars, review) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, book_id) DO UPDATE SET stars = excluded.stars, review = excluded.review, updated_at = datetime('now')`).run(me.id, id, stars, review);
  res.json({ ok: true });
}
