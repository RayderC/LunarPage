// Bringing reading data over from Kavita: progress, ratings and reviews, want-to-read, collections and reading
// lists. Only into accounts that already exist here (an admin pairs Kavita's users with LunarPage's); no
// account is ever made. Books are matched by their file's place in the library folder, then by file name.
// Kavita's database is read from a copy, never changed.
import fs from "fs";
import os from "os";
import path from "path";
import Database from "better-sqlite3";
import db from "./db";

export const kavitaDbPath = () => process.env.KAVITA_DB || "/kavita/kavita.db";

function openCopy(file: string): { k: Database.Database; done: () => void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lp-kavita-"));
  for (const ext of ["", "-wal", "-shm"]) if (fs.existsSync(file + ext)) fs.copyFileSync(file + ext, path.join(dir, "kavita.db" + ext));
  const k = new Database(path.join(dir, "kavita.db"), { fileMustExist: true });
  return { k, done: () => { k.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

interface KUser { id: number; name: string }
interface KFile { chapterId: number; seriesId: number; filePath: string; pages: number }

export interface KavitaPreview {
  found: boolean; error?: string; path: string;
  users: { id: number; name: string; match: number | null; progress: number; ratings: number; want: number; collections: number; lists: number }[];
  books: number; matched: number; unmatched: string[];
}

/** For each Kavita file, the LunarPage book it is (by path under the library folder, then by file name). */
function matchBooks(files: KFile[]): Map<number, number> {
  const ours = db.prepare("SELECT b.id, b.file_path, l.path AS root FROM books b JOIN libraries l ON l.id = b.library_id WHERE b.missing = 0").all() as { id: number; file_path: string; root: string }[];
  const byRel = new Map<string, number>(), byName = new Map<string, number>();
  for (const b of ours) {
    byRel.set(path.relative(b.root, b.file_path).split(path.sep).join("/").toLowerCase(), b.id);
    byName.set(path.basename(b.file_path).toLowerCase(), b.id);
  }
  const out = new Map<number, number>();
  for (const f of files) {
    // Kavita's paths start with its own library folder (e.g. /data/EBooks/); try dropping 1–3 leading parts.
    const parts = f.filePath.replace(/\\/g, "/").split("/").filter(Boolean);
    let id: number | undefined;
    for (let drop = 1; drop <= 3 && !id; drop++) id = byRel.get(parts.slice(drop).join("/").toLowerCase());
    id ??= byName.get(parts[parts.length - 1]?.toLowerCase() ?? "");
    if (id) out.set(f.chapterId, id);
  }
  return out;
}

function load(k: Database.Database) {
  const users = k.prepare("SELECT Id AS id, UserName AS name FROM AspNetUsers ORDER BY Id").all() as KUser[];
  const files = k.prepare("SELECT f.ChapterId AS chapterId, v.SeriesId AS seriesId, f.FilePath AS filePath, ch.Pages AS pages FROM MangaFile f JOIN Chapter ch ON ch.Id = f.ChapterId JOIN Volume v ON v.Id = ch.VolumeId").all() as KFile[];
  const bySeries = new Map<number, number[]>();
  for (const f of files) bySeries.set(f.seriesId, [...(bySeries.get(f.seriesId) ?? []), f.chapterId]);
  return { users, files, bySeries };
}

export function previewKavita(file = kavitaDbPath()): KavitaPreview {
  if (!fs.existsSync(file)) return { found: false, path: file, users: [], books: 0, matched: 0, unmatched: [] };
  let c: ReturnType<typeof openCopy> | null = null;
  try {
    c = openCopy(file);
    const { k } = c;
    const { users, files } = load(k);
    const match = matchBooks(files);
    const count = (sql: string, id: number) => (k.prepare(sql).get(id) as { n: number }).n;
    const ourUser = db.prepare("SELECT id FROM users WHERE LOWER(username) = LOWER(?)");
    return {
      found: true, path: file, books: files.length, matched: match.size,
      unmatched: files.filter((f) => !match.has(f.chapterId)).map((f) => path.basename(f.filePath)).slice(0, 50),
      users: users.map((u) => ({
        id: u.id, name: u.name, match: (ourUser.get(u.name) as { id: number } | undefined)?.id ?? null,
        progress: count("SELECT COUNT(*) n FROM AppUserProgresses WHERE AppUserId = ?", u.id),
        ratings: count("SELECT COUNT(*) n FROM AppUserRating WHERE AppUserId = ? AND (HasBeenRated = 1 OR Review != '')", u.id),
        want: count("SELECT COUNT(*) n FROM AppUserWantToRead WHERE AppUserId = ?", u.id),
        collections: count("SELECT COUNT(*) n FROM AppUserCollection WHERE AppUserId = ?", u.id),
        lists: count("SELECT COUNT(*) n FROM ReadingList WHERE AppUserId = ?", u.id),
      })),
    };
  } catch (e) {
    return { found: true, path: file, error: `Couldn't read Kavita's database: ${(e as Error).message}`, users: [], books: 0, matched: 0, unmatched: [] };
  } finally { c?.done(); }
}

export interface KavitaResult { progress: number; ratings: number; want: number; collections: number; lists: number; skipped: number }

/**
 * Imports for the paired users (Kavita user id → LunarPage user id). Newer progress here is kept: Kavita's
 * only wins where LunarPage has none for that book.
 */
export function importKavita(pairs: Record<number, number>, file = kavitaDbPath()): KavitaResult {
  const c = openCopy(file);
  try {
    const { k } = c;
    const { files, bySeries } = load(k);
    const match = matchBooks(files);
    const pagesOf = new Map(files.map((f) => [f.chapterId, f.pages]));
    const r: KavitaResult = { progress: 0, ratings: 0, want: 0, collections: 0, lists: 0, skipped: 0 };
    const valid = new Set((db.prepare("SELECT id FROM users").all() as { id: number }[]).map((u) => u.id));
    const seriesBooks = (sid: number) => (bySeries.get(sid) ?? []).map((ch) => match.get(ch)).filter((x): x is number => !!x);
    // Column names differ between Kavita versions (LastModified / LastModifiedUtc).
    const cols = new Set((k.prepare("PRAGMA table_info(AppUserProgresses)").all() as { name: string }[]).map((c) => c.name));
    const pick = (...names: string[]) => names.find((n) => cols.has(n)) ?? "NULL";
    const modCol = pick("LastModifiedUtc", "LastModified"), madeCol = pick("CreatedUtc", "Created");
    const when = (s: string | null) => (s ? s.replace("T", " ").slice(0, 19) : null);

    db.transaction(() => {
      for (const [kid, uidRaw] of Object.entries(pairs)) {
        const uid = Number(uidRaw);
        if (!valid.has(uid)) continue;
        const progress = k.prepare(`SELECT ChapterId, PagesRead, ${modCol} AS LastModifiedUtc, ${madeCol} AS CreatedUtc FROM AppUserProgresses WHERE AppUserId = ?`).all(Number(kid)) as
          { ChapterId: number; PagesRead: number; LastModifiedUtc: string | null; CreatedUtc: string | null }[];
        for (const p of progress) {
          const book = match.get(p.ChapterId);
          if (!book) { r.skipped++; continue; }
          const total = pagesOf.get(p.ChapterId) || 1;
          // EPUB pages in Kavita are the book's parts, the same as ours.
          const done = p.PagesRead >= total ? 1 : 0;
          const pct = done ? 100 : Math.min(99, (p.PagesRead / total) * 100);
          const info = db.prepare(`INSERT OR IGNORE INTO progress (user_id, book_id, locator, percent, completed, started_at, finished_at, updated_at)
            VALUES (?, ?, ?, ?, ?, COALESCE(?, datetime('now')), ?, COALESCE(?, datetime('now')))`)
            .run(uid, book, JSON.stringify({ part: Math.min(p.PagesRead, total - 1), frac: 0 }), pct, done, when(p.CreatedUtc), done ? when(p.LastModifiedUtc) : null, when(p.LastModifiedUtc));
          if (info.changes) r.progress++; else r.skipped++;
        }
        const ratings = k.prepare("SELECT SeriesId, Rating, Review, HasBeenRated FROM AppUserRating WHERE AppUserId = ?").all(Number(kid)) as { SeriesId: number; Rating: number; Review: string | null; HasBeenRated: number }[];
        for (const x of ratings) {
          const stars = x.HasBeenRated ? Math.max(0, Math.min(5, Math.round(x.Rating))) : 0;
          if (!stars && !x.Review) continue;
          for (const book of seriesBooks(x.SeriesId)) {
            if (db.prepare("INSERT OR IGNORE INTO ratings (user_id, book_id, stars, review) VALUES (?, ?, ?, ?)").run(uid, book, stars, x.Review ?? "").changes) r.ratings++;
          }
        }
        for (const w of k.prepare("SELECT SeriesId FROM AppUserWantToRead WHERE AppUserId = ?").all(Number(kid)) as { SeriesId: number }[]) {
          for (const book of seriesBooks(w.SeriesId)) if (db.prepare("INSERT OR IGNORE INTO want_to_read (user_id, book_id) VALUES (?, ?)").run(uid, book).changes) r.want++;
        }
        const shelf = (kind: string, name: string, desc: string) => {
          const have = db.prepare("SELECT id FROM shelves WHERE user_id = ? AND kind = ? AND name = ?").get(uid, kind, name) as { id: number } | undefined;
          return have?.id ?? Number(db.prepare("INSERT INTO shelves (user_id, kind, name, description) VALUES (?, ?, ?, ?)").run(uid, kind, name, desc).lastInsertRowid);
        };
        for (const col of k.prepare("SELECT Id, Title, Summary FROM AppUserCollection WHERE AppUserId = ?").all(Number(kid)) as { Id: number; Title: string; Summary: string | null }[]) {
          const sid = shelf("collection", col.Title, col.Summary ?? "");
          for (const s of k.prepare("SELECT ItemsId FROM AppUserCollectionSeries WHERE CollectionsId = ?").all(col.Id) as { ItemsId: number }[]) {
            for (const book of seriesBooks(s.ItemsId)) db.prepare("INSERT OR IGNORE INTO shelf_books (shelf_id, book_id) VALUES (?, ?)").run(sid, book);
          }
          r.collections++;
        }
        for (const list of k.prepare("SELECT Id, Title, Summary FROM ReadingList WHERE AppUserId = ?").all(Number(kid)) as { Id: number; Title: string; Summary: string | null }[]) {
          const sid = shelf("list", list.Title, list.Summary ?? "");
          for (const it of k.prepare('SELECT ChapterId, "Order" AS pos FROM ReadingListItem WHERE ReadingListId = ? ORDER BY "Order"').all(list.Id) as { ChapterId: number; pos: number }[]) {
            const book = match.get(it.ChapterId);
            if (book) db.prepare("INSERT OR IGNORE INTO shelf_books (shelf_id, book_id, position) VALUES (?, ?, ?)").run(sid, book, it.pos);
          }
          r.lists++;
        }
      }
    })();
    return r;
  } finally { c.done(); }
}
