// Book lists for the pages and OPDS: the shared query with each person's progress, want-to-read and rating.
import db from "./db";
import { visibleBooks, type Viewer } from "./access";
import { authorKey } from "./epub";

export interface BookCard {
  id: number; title: string; author: string; series: string; series_index: number | null; format: string;
  cover_at: number; has_cover: number; added_at: string; published: string; words: number; parts: number;
  percent: number | null; completed: number; updated_at: string | null; want: number; stars: number | null;
}

export type Sort = "title" | "author" | "added" | "recent" | "series" | "published";

const ORDER: Record<Sort, string> = {
  title: "LOWER(sort_title) ASC",
  author: "LOWER(b.author) ASC, LOWER(b.series) ASC, b.series_index ASC, LOWER(sort_title) ASC",
  added: "b.added_at DESC, b.id DESC",
  recent: "p.updated_at DESC NULLS LAST, b.added_at DESC",
  series: "LOWER(b.series) ASC, b.series_index ASC, LOWER(sort_title) ASC",
  published: "b.published DESC",
};

export interface BookFilter {
  q?: string; author?: string; series?: string; tag?: string; libraryId?: number; status?: "unread" | "reading" | "finished";
  want?: boolean; shelfId?: number; ids?: number[]; format?: string;
}

/** Books this person may see, with their own progress, filtered and sorted. */
export function listBooks(v: Viewer, f: BookFilter = {}, sort: Sort = "title", limit = 5000, offset = 0): BookCard[] {
  const w = visibleBooks(v);
  const where = [w.sql];
  const params: unknown[] = [v.id, v.id, v.id, ...w.params];
  if (f.q) {
    where.push("(b.title LIKE ? OR b.author LIKE ? OR b.series LIKE ? OR b.isbn = ?)");
    const like = `%${f.q.replace(/[%_]/g, "")}%`;
    params.push(like, like, like, f.q.replace(/[-\s]/g, ""));
  }
  if (f.author) { where.push("lp_author_key(b.author) = ?"); params.push(authorKey(f.author)); }
  if (f.series) { where.push("LOWER(b.series) = LOWER(?)"); params.push(f.series); }
  if (f.tag) { where.push("b.id IN (SELECT book_id FROM book_tags WHERE tag = ?)"); params.push(f.tag); }
  if (f.libraryId) { where.push("b.library_id = ?"); params.push(f.libraryId); }
  if (f.format) { where.push("b.format = ?"); params.push(f.format); }
  if (f.status === "unread") where.push("p.book_id IS NULL");
  if (f.status === "reading") where.push("p.book_id IS NOT NULL AND p.completed = 0");
  if (f.status === "finished") where.push("p.completed = 1");
  if (f.want) where.push("wt.book_id IS NOT NULL");
  if (f.shelfId) { where.push("b.id IN (SELECT book_id FROM shelf_books WHERE shelf_id = ?)"); params.push(f.shelfId); }
  if (f.ids) { where.push(`b.id IN (${f.ids.map(() => "?").join(",") || "NULL"})`); params.push(...f.ids); }
  const order = f.shelfId && sort === "title" ? "(SELECT position FROM shelf_books WHERE shelf_id = " + Number(f.shelfId) + " AND book_id = b.id), LOWER(sort_title)" : ORDER[sort] ?? ORDER.title;
  return db.prepare(`
    SELECT b.id, b.title, b.author, b.series, b.series_index, b.format, b.cover_at, b.cover != '' AS has_cover, b.added_at,
           b.published, b.words, b.parts,
           p.percent, COALESCE(p.completed, 0) AS completed, p.updated_at, wt.book_id IS NOT NULL AS want, r.stars,
           ltrim(CASE WHEN LOWER(b.title) LIKE 'the %' THEN substr(b.title, 5) WHEN LOWER(b.title) LIKE 'a %' THEN substr(b.title, 3) ELSE b.title END) AS sort_title
    FROM books b
    LEFT JOIN progress p ON p.book_id = b.id AND p.user_id = ?
    LEFT JOIN want_to_read wt ON wt.book_id = b.id AND wt.user_id = ?
    LEFT JOIN ratings r ON r.book_id = b.id AND r.user_id = ? AND r.stars > 0
    WHERE ${where.join(" AND ")}
    ORDER BY ${order}
    LIMIT ? OFFSET ?
  `).all(...params, limit, offset) as BookCard[];
}

/** Authors with how many books each, one row per person however their name is spelled. */
export function listAuthors(v: Viewer): { name: string; key: string; books: number; cover_id: number }[] {
  const w = visibleBooks(v);
  const rows = db.prepare(`SELECT b.author, b.id, b.cover != '' AS has_cover FROM books b WHERE ${w.sql} AND b.author != '' ORDER BY b.added_at`).all(...w.params) as
    { author: string; id: number; has_cover: number }[];
  const by = new Map<string, { name: string; key: string; books: number; cover_id: number; names: Map<string, number> }>();
  for (const r of rows) {
    const key = authorKey(r.author);
    const a = by.get(key) ?? { name: r.author, key, books: 0, cover_id: r.id, names: new Map() };
    a.books++;
    a.names.set(r.author, (a.names.get(r.author) ?? 0) + 1);
    if (r.has_cover) a.cover_id = r.id;
    by.set(key, a);
  }
  // Show the spelling used most.
  return [...by.values()].map((a) => ({ name: [...a.names].sort((x, y) => y[1] - x[1])[0][0], key: a.key, books: a.books, cover_id: a.cover_id }))
    .sort((x, y) => x.name.split(" ").pop()!.localeCompare(y.name.split(" ").pop()!) || x.name.localeCompare(y.name));
}

export function listSeries(v: Viewer): { name: string; books: number; author: string; cover_id: number }[] {
  const w = visibleBooks(v);
  return db.prepare(`
    SELECT b.series AS name, COUNT(*) AS books, MIN(b.author) AS author,
           (SELECT b2.id FROM books b2 WHERE b2.series = b.series AND b2.missing = 0 ORDER BY b2.series_index LIMIT 1) AS cover_id
    FROM books b WHERE ${w.sql} AND b.series != '' GROUP BY LOWER(b.series) ORDER BY LOWER(b.series)
  `).all(...w.params) as { name: string; books: number; author: string; cover_id: number }[];
}

export function listTags(v: Viewer): { tag: string; books: number }[] {
  const w = visibleBooks(v);
  return db.prepare(`SELECT t.tag, COUNT(*) books FROM book_tags t JOIN books b ON b.id = t.book_id WHERE ${w.sql} GROUP BY t.tag ORDER BY books DESC, t.tag`).all(...w.params) as { tag: string; books: number }[];
}
