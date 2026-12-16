// Reading time: the reader reports the seconds actively spent reading, every half minute or so.
//   POST { seconds, day? }   day is the reader's local date (YYYY-MM-DD) so streaks follow their clock
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../../lib/db";
import { requireUser, one } from "../../../../lib/opsApi";
import { canSeeBook } from "../../../../lib/access";

export const config = { api: { bodyParser: { sizeLimit: "1kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  const id = Number(one(req.query.id));
  if (!Number.isInteger(id) || !canSeeBook(me, id)) return res.status(404).json({ message: "No such book" });
  const secs = Math.round(Number(req.body?.seconds));
  if (!Number.isFinite(secs) || secs <= 0) return res.status(400).json({ message: "Bad time" });
  const today = new Date().toISOString().slice(0, 10);
  let day = typeof req.body?.day === "string" && /^\d{4}-\d{2}-\d{2}$/.test(req.body.day) ? req.body.day : today;
  // Within a day either side of the server's date (time zones), never further.
  if (Math.abs(Date.parse(day) - Date.parse(today)) > 36 * 3600 * 1000) day = today;
  db.prepare(`
    INSERT INTO reading_time (user_id, book_id, day, seconds) VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, book_id, day) DO UPDATE SET seconds = MIN(seconds + excluded.seconds, 86400)
  `).run(me.id, id, day, Math.min(secs, 300));
  res.json({ ok: true });
}
