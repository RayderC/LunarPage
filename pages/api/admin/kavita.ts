// (admin) Import from Kavita.
//   GET                              what's in Kavita's database and how it pairs up (nothing is changed)
//   POST { pairs: { kavitaUserId: lunarUserId } }   import for those people
import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../lib/opsApi";
import { previewKavita, importKavita } from "../../../lib/kavita";

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!(await requireAdmin(req, res))) return;
  if (req.method === "GET") return res.json(previewKavita());
  if (req.method === "POST") {
    const pairs = req.body?.pairs;
    if (!pairs || typeof pairs !== "object") return res.status(400).json({ message: "Pair at least one person" });
    const clean: Record<number, number> = {};
    for (const [k, v] of Object.entries(pairs)) if (Number.isInteger(Number(k)) && Number.isInteger(v)) clean[Number(k)] = v as number;
    if (!Object.keys(clean).length) return res.status(400).json({ message: "Pair at least one person" });
    try { return res.json(importKavita(clean)); } catch (e) { return res.status(500).json({ message: (e as Error).message }); }
  }
  res.status(405).end();
}
