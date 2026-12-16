// (admin) One download: POST ?action=retry | cancel, DELETE to take it off the list.
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../lib/db";
import { requireAdmin, one } from "../../../lib/opsApi";
import { cancel, retry } from "../../../lib/downloads";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!(await requireAdmin(req, res))) return;
  const id = Number(one(req.query.id));
  if (!db.prepare("SELECT 1 FROM downloads WHERE id = ?").get(id)) return res.status(404).json({ message: "Not found" });
  if (req.method === "POST") {
    const a = one(req.query.action);
    if (a === "retry") retry(id); else if (a === "cancel") cancel(id); else return res.status(400).json({ message: "Unknown action" });
    return res.json({ ok: true });
  }
  if (req.method === "DELETE") {
    cancel(id);
    db.prepare("DELETE FROM downloads WHERE id = ?").run(id);
    return res.json({ ok: true });
  }
  res.status(405).end();
}
