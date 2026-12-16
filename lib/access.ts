// Who can see which books. Admins see everything. Other people see every library unless an admin limited
// them to some (users.all_libraries = 0 plus rows in user_libraries).
import db from "./db";

export interface Viewer { id: number; isAdmin?: boolean }

/** An SQL condition on books alias `b` that keeps only what this person may see, plus its parameters. */
export function visibleBooks(v: Viewer, alias = "b"): { sql: string; params: unknown[] } {
  if (v.isAdmin) return { sql: `${alias}.missing = 0`, params: [] };
  return {
    sql: `${alias}.missing = 0 AND (
      (SELECT all_libraries FROM users WHERE id = ?) = 1
      OR ${alias}.library_id IN (SELECT library_id FROM user_libraries WHERE user_id = ?))`,
    params: [v.id, v.id],
  };
}

export function canSeeBook(v: Viewer, bookId: number): boolean {
  const w = visibleBooks(v);
  return !!db.prepare(`SELECT 1 FROM books b WHERE b.id = ? AND ${w.sql}`).get(bookId, ...w.params);
}

export interface BookRow {
  id: number; library_id: number; file_path: string; format: string; title: string; author: string; series: string;
  series_index: number | null; description: string; publisher: string; published: string; language: string; isbn: string;
  cover: string; cover_at: number; file_size: number; parts: number; words: number; edited: number; missing: number;
  source: string; source_url: string; added_at: string; updated_at: string;
}

/** A book this person may see, or undefined. */
export function bookFor(v: Viewer, bookId: number): BookRow | undefined {
  const w = visibleBooks(v);
  return db.prepare(`SELECT b.* FROM books b WHERE b.id = ? AND ${w.sql}`).get(bookId, ...w.params) as BookRow | undefined;
}
