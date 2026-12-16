// (admin) A new cover from a picture.  POST, body: the image bytes (Content-Type image/*), up to 15 MB.
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../../lib/db";
import { requireAdmin, one } from "../../../../lib/opsApi";
import { saveCover } from "../../../../lib/library";

export const config = { api: { bodyParser: false } };
const EXT: Record<string, string> = { "image/jpeg": ".jpg", "image/png": ".png", "image/webp": ".webp", "image/gif": ".gif" };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();
  if (!(await requireAdmin(req, res))) return;
  const id = Number(one(req.query.id));
  if (!db.prepare("SELECT 1 FROM books WHERE id = ?").get(id)) return res.status(404).json({ message: "No such book" });
  const ext = EXT[String(req.headers["content-type"] ?? "").split(";")[0]];
  if (!ext) return res.status(400).json({ message: "Send a JPG, PNG, WebP or GIF" });
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 15 * 1024 * 1024) return res.status(413).json({ message: "That picture is too big (15 MB at most)" });
    chunks.push(c as Buffer);
  }
  saveCover(id, Buffer.concat(chunks), ext);
  db.prepare("UPDATE books SET edited = 1 WHERE id = ?").run(id);
  res.json({ ok: true });
}
