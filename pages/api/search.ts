// (admin) Search the book sources.  GET ?q=   → hits, each marked if the library already has that title.
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../lib/db";
import { requireAdmin, one } from "../../lib/opsApi";
import { searchBooks } from "../../lib/sources/books";
import { checkRateLimit } from "../../lib/rateLimit";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).end();
  const s = await requireAdmin(req, res);
  if (!s) return;
  const q = one(req.query.q).trim().slice(0, 200);
  if (q.length < 2) return res.json([]);
  if (!checkRateLimit(`search:${s.user!.id}`, 20, 60_000)) return res.status(429).json({ message: "Too many searches. Wait a minute." });
  try {
    const hits = await searchBooks(q);
    const have = db.prepare("SELECT id FROM books WHERE LOWER(title) = LOWER(?) AND missing = 0 LIMIT 1");
    res.json(hits.slice(0, 60).map((h) => ({ ...h, have: (have.get(h.title) as { id: number } | undefined)?.id ?? null })));
  } catch (e) {
    res.status(502).json({ message: (e as Error).message });
  }
}
