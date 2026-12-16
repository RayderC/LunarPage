// One bookmark or highlight: PATCH { note?, color? } or DELETE.
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../lib/db";
import { requireUser, one } from "../../../lib/opsApi";

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };
const COLORS = ["yellow", "green", "blue", "pink", "purple"];

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireUser(req, res);
  if (!s) return;
  const id = Number(one(req.query.id));
  const mark = db.prepare("SELECT id FROM marks WHERE id = ? AND user_id = ?").get(id, s.user!.id);
  if (!mark) return res.status(404).json({ message: "Not found" });
  if (req.method === "DELETE") {
    db.prepare("DELETE FROM marks WHERE id = ?").run(id);
    return res.json({ ok: true });
  }
  if (req.method === "PATCH") {
    const { note, color } = req.body ?? {};
    if (typeof note === "string") db.prepare("UPDATE marks SET note = ? WHERE id = ?").run(note.slice(0, 5000), id);
    if (COLORS.includes(color)) db.prepare("UPDATE marks SET color = ? WHERE id = ?").run(color, id);
    return res.json({ ok: true });
  }
  res.status(405).end();
}
