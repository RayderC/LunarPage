// Where this person is in a book.
//   PUT { locator, percent, completed? }   saved by the reader as pages turn
//   DELETE                                  forget it (mark unread)
//   POST { completed: true|false }          mark finished / not finished from the book page
//   POST { locator, percent }               same as PUT (sendBeacon can only POST)
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../../lib/db";
import { requireUser, one } from "../../../../lib/opsApi";
import { canSeeBook } from "../../../../lib/access";

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  const id = Number(one(req.query.id));
  if (!Number.isInteger(id) || !canSeeBook(me, id)) return res.status(404).json({ message: "No such book" });

  // POST with a locator is the same as PUT: the reader sends its last position with sendBeacon (always POST)
  // when the page is closed.
  if (req.method === "PUT" || (req.method === "POST" && req.body?.locator !== undefined)) {
    const { locator, percent } = req.body ?? {};
    const pct = Number(percent);
    const loc = JSON.stringify(locator ?? {});
    if (!Number.isFinite(pct) || pct < 0 || pct > 100 || loc.length > 1000) return res.status(400).json({ message: "Bad position" });
    // Reaching the very end counts as finished; going back to re-read doesn't un-finish it.
    const done = req.body?.completed === true || pct >= 99.5 ? 1 : 0;
    db.prepare(`
      INSERT INTO progress (user_id, book_id, locator, percent, completed, finished_at) VALUES (?, ?, ?, ?, ?, CASE WHEN ? = 1 THEN datetime('now') END)
      ON CONFLICT (user_id, book_id) DO UPDATE SET locator = excluded.locator, percent = excluded.percent,
        completed = MAX(completed, excluded.completed),
        finished_at = CASE WHEN completed = 0 AND excluded.completed = 1 THEN datetime('now') ELSE finished_at END,
        updated_at = datetime('now')
    `).run(me.id, id, loc, pct, done, done);
    // Started it: off the want-to-read list.
    db.prepare("DELETE FROM want_to_read WHERE user_id = ? AND book_id = ?").run(me.id, id);
    return res.json({ ok: true, completed: !!done });
  }

  if (req.method === "POST") {
    const completed = req.body?.completed === true;
    db.prepare(`
      INSERT INTO progress (user_id, book_id, percent, completed, finished_at) VALUES (?, ?, ?, ?, CASE WHEN ? THEN datetime('now') END)
      ON CONFLICT (user_id, book_id) DO UPDATE SET completed = excluded.completed, percent = CASE WHEN excluded.completed = 1 THEN 100 ELSE percent END,
        finished_at = excluded.finished_at, updated_at = datetime('now')
    `).run(me.id, id, completed ? 100 : 0, completed ? 1 : 0, completed ? 1 : 0);
    if (completed) db.prepare("DELETE FROM want_to_read WHERE user_id = ? AND book_id = ?").run(me.id, id);
    return res.json({ ok: true });
  }

  if (req.method === "DELETE") {
    db.prepare("DELETE FROM progress WHERE user_id = ? AND book_id = ?").run(me.id, id);
    return res.json({ ok: true });
  }
  res.status(405).end();
}
