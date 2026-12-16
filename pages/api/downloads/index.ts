// (admin) The download queue.
//   GET                                   newest first (last 200)
//   POST { title, author, md5s[], ext, libraryId? }   add a book to the queue
//   DELETE ?finished=1                    clear finished, failed and cancelled ones from the list
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../lib/db";
import { requireAdmin, one } from "../../../lib/opsApi";
import { enqueue } from "../../../lib/downloads";

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireAdmin(req, res);
  if (!s) return;
  if (req.method === "GET") {
    return res.json(db.prepare("SELECT id, title, author, status, error_message, progress_pct, book_id, added_at, updated_at FROM downloads ORDER BY id DESC LIMIT 200").all());
  }
  if (req.method === "POST") {
    const { title, author, md5s, ext, libraryId } = req.body ?? {};
    if (typeof title !== "string" || !title.trim()) return res.status(400).json({ message: "A title is needed" });
    if (!Array.isArray(md5s) || !md5s.length || !md5s.every((m) => typeof m === "string" && /^[0-9a-f]{32}$/.test(m))) return res.status(400).json({ message: "Bad file" });
    if (ext !== "epub" && ext !== "pdf") return res.status(400).json({ message: "Only EPUB and PDF" });
    const id = enqueue({ title: title.trim(), author: String(author ?? "").trim(), md5s: md5s.slice(0, 7), ext, libraryId: Number.isInteger(libraryId) ? libraryId : null, userId: s.user!.id });
    return res.json({ id });
  }
  if (req.method === "DELETE" && one(req.query.finished) === "1") {
    db.prepare("DELETE FROM downloads WHERE status IN ('done', 'failed', 'cancelled')").run();
    return res.json({ ok: true });
  }
  res.status(405).end();
}
