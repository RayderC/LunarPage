// (admin) Libraries: folders of books.
//   GET                          each with its book count and whether the folder is there
//   POST { name, path }          add one (then scan)
//   PUT { id, name }             rename
//   DELETE ?id=                  forget one and its books (files stay on disk); not the last one
import fs from "fs";
import path from "path";
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../lib/db";
import { requireAdmin, one } from "../../../lib/opsApi";
import { scanAll } from "../../../lib/library";

export const config = { api: { bodyParser: { sizeLimit: "8kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!(await requireAdmin(req, res))) return;
  if (req.method === "GET") {
    const libs = db.prepare("SELECT l.id, l.name, l.path, (SELECT COUNT(*) FROM books b WHERE b.library_id = l.id AND b.missing = 0) AS books, (SELECT COUNT(*) FROM books b WHERE b.library_id = l.id AND b.missing = 1) AS missing FROM libraries l ORDER BY l.name").all() as { path: string }[];
    return res.json(libs.map((l) => ({ ...l, exists: fs.existsSync(l.path) })));
  }
  if (req.method === "POST") {
    const name = String(req.body?.name ?? "").trim().slice(0, 60);
    const p = String(req.body?.path ?? "").trim();
    if (!name || !p) return res.status(400).json({ message: "Give a name and a folder" });
    if (!path.isAbsolute(p)) return res.status(400).json({ message: "The folder must be a full path, like /EBooks/Kids" });
    if (!fs.existsSync(p) || !fs.statSync(p).isDirectory()) return res.status(400).json({ message: "LunarPage can't see that folder. In Docker, mount it into the container first." });
    try { db.prepare("INSERT INTO libraries (name, path) VALUES (?, ?)").run(name, path.resolve(p)); } catch { return res.status(400).json({ message: "That folder is already a library" }); }
    scanAll().catch(() => {});
    return res.json({ ok: true });
  }
  if (req.method === "PUT") {
    const name = String(req.body?.name ?? "").trim().slice(0, 60);
    if (!name) return res.status(400).json({ message: "Give it a name" });
    db.prepare("UPDATE libraries SET name = ? WHERE id = ?").run(name, Number(req.body?.id));
    return res.json({ ok: true });
  }
  if (req.method === "DELETE") {
    if ((db.prepare("SELECT COUNT(*) n FROM libraries").get() as { n: number }).n <= 1) return res.status(400).json({ message: "LunarPage needs at least one library" });
    db.prepare("DELETE FROM libraries WHERE id = ?").run(Number(one(req.query.id)));
    return res.json({ ok: true });
  }
  res.status(405).end();
}
