// Bookmarks and highlights in one book.
//   GET                                       this person's, in reading order
//   POST { kind, locator, text?, note?, color? }
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../../lib/db";
import { requireUser, one } from "../../../../lib/opsApi";
import { canSeeBook } from "../../../../lib/access";

export const config = { api: { bodyParser: { sizeLimit: "32kb" } } };
const COLORS = ["yellow", "green", "blue", "pink", "purple"];

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  const id = Number(one(req.query.id));
  if (!Number.isInteger(id) || !canSeeBook(me, id)) return res.status(404).json({ message: "No such book" });

  if (req.method === "GET") {
    const rows = db.prepare("SELECT id, kind, locator, text, note, color, created_at FROM marks WHERE user_id = ? AND book_id = ?").all(me.id, id) as { locator: string }[];
    const out = rows.map((r) => ({ ...r, locator: JSON.parse(r.locator) as { part?: number; frac?: number; page?: number; start?: number } }));
    out.sort((a, b) => ((a.locator.part ?? a.locator.page ?? 0) - (b.locator.part ?? b.locator.page ?? 0)) || ((a.locator.start ?? a.locator.frac ?? 0) - (b.locator.start ?? b.locator.frac ?? 0)));
    return res.json(out);
  }
  if (req.method === "POST") {
    const { kind, locator, text, note, color } = req.body ?? {};
    if (kind !== "bookmark" && kind !== "highlight") return res.status(400).json({ message: "Bad kind" });
    const loc = JSON.stringify(locator ?? {});
    if (loc.length > 1000) return res.status(400).json({ message: "Bad position" });
    const info = db.prepare("INSERT INTO marks (user_id, book_id, kind, locator, text, note, color) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(me.id, id, kind, loc, String(text ?? "").slice(0, 5000), String(note ?? "").slice(0, 5000), COLORS.includes(color) ? color : "yellow");
    return res.json({ id: Number(info.lastInsertRowid) });
  }
  res.status(405).end();
}
