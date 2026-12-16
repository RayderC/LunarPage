// Following authors: you get a push when a new book by them is added (download or upload).
//   GET                        the authors you follow
//   PUT { author }   DELETE ?author=
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../lib/db";
import { requireUser, one } from "../../../lib/opsApi";
import { authorKey } from "../../../lib/epub";

export const config = { api: { bodyParser: { sizeLimit: "4kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const s = await requireUser(req, res);
  if (!s) return;
  const uid = s.user!.id;
  const all = () => (db.prepare("SELECT author FROM author_follows WHERE user_id = ? ORDER BY author").all(uid) as { author: string }[]).map((r) => r.author);
  if (req.method === "GET") return res.json(all());
  if (req.method === "PUT") {
    const a = typeof req.body?.author === "string" ? req.body.author.trim().slice(0, 200) : "";
    if (!a) return res.status(400).json({ message: "Which author?" });
    if (!all().some((x) => authorKey(x) === authorKey(a))) db.prepare("INSERT OR IGNORE INTO author_follows (user_id, author) VALUES (?, ?)").run(uid, a);
    return res.json(all());
  }
  if (req.method === "DELETE") {
    const key = authorKey(one(req.query.author));
    for (const a of all()) if (authorKey(a) === key) db.prepare("DELETE FROM author_follows WHERE user_id = ? AND author = ?").run(uid, a);
    return res.json(all());
  }
  res.status(405).end();
}
