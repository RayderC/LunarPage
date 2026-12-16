// (admin) Look a book up on Open Library.  GET ?title=&author=
import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin, one } from "../../../lib/opsApi";
import { searchOpenLibrary, coverUrl } from "../../../lib/openlibrary";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).end();
  if (!(await requireAdmin(req, res))) return;
  const title = one(req.query.title).trim();
  if (!title) return res.status(400).json({ message: "Give a title" });
  try {
    const hits = await searchOpenLibrary(title.slice(0, 200), one(req.query.author).trim().slice(0, 100));
    res.json(hits.map((h) => ({ ...h, cover: h.coverId ? `/api/proxy-img?url=${encodeURIComponent(coverUrl(h.coverId, "M"))}` : null })));
  } catch (e) {
    res.status(502).json({ message: `Open Library didn't answer: ${(e as Error).message}` });
  }
}
