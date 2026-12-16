// The library, as this person may see it.
//   GET ?q=&author=&series=&tag=&library=&status=unread|reading|finished&want=1&shelf=&format=&sort=&limit=&offset=
//   GET ?view=authors | series | tags   the groupings instead of books
import type { NextApiRequest, NextApiResponse } from "next";
import { requireUser, one } from "../../../lib/opsApi";
import { listBooks, listAuthors, listSeries, listTags, type Sort } from "../../../lib/books";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).end();
  const s = await requireUser(req, res);
  if (!s) return;
  const me = s.user!;
  const view = one(req.query.view);
  if (view === "authors") return res.json(listAuthors(me));
  if (view === "series") return res.json(listSeries(me));
  if (view === "tags") return res.json(listTags(me));
  const num = (k: string) => { const n = Number(one(req.query[k])); return Number.isInteger(n) && n > 0 ? n : undefined; };
  const status = one(req.query.status);
  const books = listBooks(me, {
    q: one(req.query.q).trim().slice(0, 200) || undefined,
    author: one(req.query.author) || undefined,
    series: one(req.query.series) || undefined,
    tag: one(req.query.tag) || undefined,
    libraryId: num("library"),
    format: ["epub", "pdf"].includes(one(req.query.format)) ? one(req.query.format) : undefined,
    status: status === "unread" || status === "reading" || status === "finished" ? status : undefined,
    want: one(req.query.want) === "1",
    shelfId: num("shelf"),
  }, (one(req.query.sort) || "title") as Sort, Math.min(num("limit") ?? 5000, 5000), num("offset") ?? 0);
  res.json(books);
}
