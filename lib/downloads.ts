// The download queue: one book at a time, in the order added. A finished file goes into the library as
// <Author>/<Title> by <Author>.<ext> and is read in; people who follow its author get a push.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import db from "./db";
import { fetchBook } from "./sources/books";
import { addBookFile, workRoot } from "./ingest";
import { sendPushToUser } from "./webpush";
import { authorKey } from "./epub";

export interface DownloadRow {
  id: number; title: string; author: string; source: string; source_url: string; library_id: number | null;
  status: string; error_message: string; progress_pct: number; book_id: number | null; added_at: string; updated_at: string;
}

/** source_url for a search hit: md5s (best first) and the format. */
export const hitUrl = (md5s: string[], ext: string) => `md5:${md5s.join(",")}#${ext}`;
export function parseHitUrl(u: string): { md5s: string[]; ext: string } {
  const m = u.match(/^md5:([0-9a-f,]+)#(epub|pdf)$/);
  if (!m) throw new Error("Bad download address");
  return { md5s: m[1].split(",").filter((x) => /^[0-9a-f]{32}$/.test(x)), ext: m[2] };
}

const g = globalThis as unknown as { __lpWorker?: { running: boolean; current?: { id: number; abort: AbortController }; wake?: () => void } };
const worker = (g.__lpWorker ??= { running: false });

export function enqueue(d: { title: string; author: string; md5s: string[]; ext: string; libraryId?: number | null; userId: number }): number {
  const info = db.prepare("INSERT INTO downloads (title, author, source, source_url, library_id, added_by) VALUES (?, ?, 'annas', ?, ?, ?)")
    .run(d.title.slice(0, 300), d.author.slice(0, 200), hitUrl(d.md5s, d.ext), d.libraryId ?? null, d.userId);
  worker.wake?.();
  return Number(info.lastInsertRowid);
}

export function cancel(id: number) {
  if (worker.current?.id === id) worker.current.abort.abort(new Error("Cancelled"));
  db.prepare("UPDATE downloads SET status = 'cancelled', updated_at = datetime('now') WHERE id = ? AND status IN ('queued', 'downloading')").run(id);
}

export function retry(id: number) {
  db.prepare("UPDATE downloads SET status = 'queued', error_message = '', progress_pct = 0, updated_at = datetime('now') WHERE id = ? AND status IN ('failed', 'cancelled')").run(id);
  worker.wake?.();
}

async function runOne(row: DownloadRow) {
  const abort = new AbortController();
  worker.current = { id: row.id, abort };
  const set = db.prepare("UPDATE downloads SET progress_pct = ?, updated_at = datetime('now') WHERE id = ?");
  let lastPct = -1;
  const dir = path.join(workRoot(), `dl-${crypto.randomUUID()}`);
  fs.mkdirSync(dir, { recursive: true });
  try {
    db.prepare("UPDATE downloads SET status = 'downloading', error_message = '', updated_at = datetime('now') WHERE id = ?").run(row.id);
    const { md5s, ext } = parseHitUrl(row.source_url);
    const got = await fetchBook(md5s, ext, dir, (n, total) => {
      const pct = Math.floor((n / total) * 100);
      if (pct !== lastPct) { lastPct = pct; set.run(pct, row.id); }
    }, abort.signal);
    const name = `${row.title}${row.author ? ` by ${row.author}` : ""}.${got.ext}`;
    const { id: bookId, duplicate } = await addBookFile(got.file, name, {
      libraryId: row.library_id, title: row.title, author: row.author, source: "annas", sourceUrl: `md5:${md5s[0]}`,
    });
    db.prepare("UPDATE downloads SET status = 'done', progress_pct = 100, book_id = ?, error_message = ?, updated_at = datetime('now') WHERE id = ?")
      .run(bookId, duplicate ? "Already in the library" : "", row.id);
    if (!duplicate) announce(bookId);
  } catch (e) {
    const cancelled = abort.signal.aborted;
    db.prepare("UPDATE downloads SET status = ?, error_message = ?, updated_at = datetime('now') WHERE id = ?")
      .run(cancelled ? "cancelled" : "failed", cancelled ? "" : (e as Error).message.slice(0, 1000), row.id);
  } finally {
    worker.current = undefined;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Tells the people who follow this book's author that it arrived. */
export function announce(bookId: number) {
  const b = db.prepare("SELECT id, title, author FROM books WHERE id = ?").get(bookId) as { id: number; title: string; author: string } | undefined;
  if (!b?.author) return;
  const key = authorKey(b.author);
  const people = db.prepare("SELECT user_id, author FROM author_follows").all() as { user_id: number; author: string }[];
  for (const p of people.filter((x) => authorKey(x.author) === key)) {
    sendPushToUser(p.user_id, { title: `New from ${b.author}`, body: b.title, url: `/book/${b.id}` }).catch(() => {});
  }
}

/** Starts the queue (once). Leftovers from a restart go back in the queue. */
export function startWorker() {
  if (worker.running) return;
  worker.running = true;
  db.prepare("UPDATE downloads SET status = 'queued' WHERE status = 'downloading'").run();
  (async () => {
    for (;;) {
      const row = db.prepare("SELECT * FROM downloads WHERE status = 'queued' ORDER BY id LIMIT 1").get() as DownloadRow | undefined;
      if (row) { await runOne(row); continue; }
      await new Promise<void>((r) => { const t = setTimeout(r, 30_000); worker.wake = () => { clearTimeout(t); r(); }; });
      worker.wake = undefined;
    }
  })().catch((e) => { console.error("[downloads] worker stopped:", e); worker.running = false; });
}
