import Database from "better-sqlite3";
import path from "path";
import fs from "fs";
import { authorKey } from "./epub";

// During `next build`, many workers import this module at once and would compete for the same SQLite
// file, so the build phase gets an in-memory DB. Callers that need data at build time catch errors.
const isBuildPhase = process.env.NEXT_PHASE === "phase-production-build";

const dbPath = isBuildPhase
  ? ":memory:"
  : process.env.DATABASE_PATH || path.resolve(process.cwd(), "lunarpage.db");

if (!isBuildPhase) {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

/**
 * Schema changes, in order. Each runs once; the count done is kept in PRAGMA user_version, so a new
 * change is a new entry at the end, never an edit to an old one.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT UNIQUE NOT NULL,
    password TEXT NOT NULL DEFAULT '',
    email TEXT NOT NULL DEFAULT '',
    is_admin INTEGER NOT NULL DEFAULT 0,
    token_version INTEGER NOT NULL DEFAULT 0,
    amethyst_id TEXT,
    role_at INTEGER NOT NULL DEFAULT 0,
    opds_key TEXT NOT NULL DEFAULT '',
    -- 1: sees every library; 0: only the ones in user_libraries.
    all_libraries INTEGER NOT NULL DEFAULT 1,
    reader_prefs TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE UNIQUE INDEX users_amethyst_id ON users(amethyst_id) WHERE amethyst_id IS NOT NULL;

  CREATE TABLE site_config (key TEXT PRIMARY KEY, value TEXT NOT NULL DEFAULT '');

  CREATE TABLE libraries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    path TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE user_libraries (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    PRIMARY KEY (user_id, library_id)
  );

  CREATE TABLE books (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    library_id INTEGER NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
    file_path TEXT UNIQUE NOT NULL,
    format TEXT NOT NULL,                 -- epub | pdf
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    series TEXT NOT NULL DEFAULT '',
    series_index REAL,
    description TEXT NOT NULL DEFAULT '',
    publisher TEXT NOT NULL DEFAULT '',
    published TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT '',
    isbn TEXT NOT NULL DEFAULT '',
    cover TEXT NOT NULL DEFAULT '',       -- file name in the covers folder
    cover_at INTEGER NOT NULL DEFAULT 0,
    file_size INTEGER NOT NULL DEFAULT 0,
    file_mtime INTEGER NOT NULL DEFAULT 0,
    -- PDFs: pages. EPUBs: sections in reading order.
    parts INTEGER NOT NULL DEFAULT 0,
    -- Rough length in words (EPUB) or pages × 300 (PDF), for time-left estimates.
    words INTEGER NOT NULL DEFAULT 0,
    -- 1 once someone edits the details by hand: rescans then leave them alone.
    edited INTEGER NOT NULL DEFAULT 0,
    missing INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_books_library ON books(library_id);
  CREATE INDEX idx_books_author ON books(author);
  CREATE INDEX idx_books_series ON books(series, series_index);

  CREATE TABLE book_tags (
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    tag TEXT NOT NULL,
    PRIMARY KEY (book_id, tag)
  );

  CREATE TABLE progress (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    -- Where the reader is: {"part": n, "frac": 0..1} for EPUB, {"page": n} for PDF (both 0-based).
    locator TEXT NOT NULL DEFAULT '{}',
    percent REAL NOT NULL DEFAULT 0,
    completed INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL DEFAULT (datetime('now')),
    finished_at TEXT,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, book_id)
  );
  CREATE INDEX idx_progress_recent ON progress(user_id, updated_at DESC);

  -- Seconds read per person, book and day: the stats come from this.
  CREATE TABLE reading_time (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    day TEXT NOT NULL,
    seconds INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (user_id, book_id, day)
  );

  CREATE TABLE marks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,                   -- bookmark | highlight
    locator TEXT NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    note TEXT NOT NULL DEFAULT '',
    color TEXT NOT NULL DEFAULT 'yellow',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_marks_book ON marks(user_id, book_id);

  CREATE TABLE ratings (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    stars INTEGER NOT NULL DEFAULT 0,
    review TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, book_id)
  );

  CREATE TABLE want_to_read (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, book_id)
  );

  -- Shelves: kind 'collection' is an unordered group, 'list' a reading list in a set order.
  CREATE TABLE shelves (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE shelf_books (
    shelf_id INTEGER NOT NULL REFERENCES shelves(id) ON DELETE CASCADE,
    book_id INTEGER NOT NULL REFERENCES books(id) ON DELETE CASCADE,
    position INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (shelf_id, book_id)
  );

  CREATE TABLE downloads (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    title TEXT NOT NULL,
    author TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL,
    source_url TEXT NOT NULL,
    library_id INTEGER REFERENCES libraries(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'queued',  -- queued | downloading | done | failed | cancelled
    error_message TEXT NOT NULL DEFAULT '',
    progress_pct REAL NOT NULL DEFAULT 0,
    book_id INTEGER REFERENCES books(id) ON DELETE SET NULL,
    added_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
    added_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_downloads_status ON downloads(status);

  -- Authors someone follows: new books by them found on the sources are announced.
  CREATE TABLE author_follows (
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    author TEXT NOT NULL,
    seen TEXT NOT NULL DEFAULT '[]',      -- titles already known, normalised
    checked_at TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (user_id, author)
  );

  CREATE TABLE push_subscriptions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE(user_id, endpoint)
  );
  CREATE TABLE push_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER,
    endpoint_host TEXT NOT NULL DEFAULT '',
    status_code INTEGER,
    error TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX idx_push_log_created ON push_log(created_at DESC);

  CREATE TABLE sign_ins (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    ip TEXT,
    device TEXT,
    ok INTEGER NOT NULL DEFAULT 1
  );
  CREATE INDEX idx_sign_ins_user ON sign_ins(user_id, at);
  `,
];

/** Opens the database and brings its tables up to date. */
function open(): Database.Database {
  const db = new Database(dbPath);
  db.pragma("busy_timeout = 5000");
  db.pragma("journal_mode = WAL");
  db.pragma("foreign_keys = ON");
  // Groups "R.F. Kuang" with "R. F. Kuang" in queries (see authorKey).
  db.function("lp_author_key", { deterministic: true }, (s: unknown) => authorKey(String(s ?? "")));
  const done = db.pragma("user_version", { simple: true }) as number;
  for (let i = done; i < MIGRATIONS.length; i++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[i]);
      db.pragma(`user_version = ${i + 1}`);
    })();
  }
  return db;
}

const g = globalThis as unknown as { __lunarpageDb?: Database.Database };

/**
 * Opened on first use and shared by every part of the server, so a restore can close it and swap the file.
 * The next query opens it again.
 */
const db = new Proxy({} as Database.Database, {
  get(_target, prop) {
    const real = g.__lunarpageDb ?? (g.__lunarpageDb = open());
    const value = Reflect.get(real, prop);
    return typeof value === "function" ? value.bind(real) : value;
  },
});

export const DB_PATH = dbPath;

/** Where cover thumbnails are kept, next to the database. */
export const COVERS_DIR = process.env.COVERS_DIRECTORY || path.join(path.dirname(dbPath === ":memory:" ? path.resolve("x") : dbPath), "covers");

/** Closes the database so a restore can swap the file. */
export function closeDb() {
  g.__lunarpageDb?.close();
  g.__lunarpageDb = undefined;
}

export function getSiteConfig(): Record<string, string> {
  const rows = db.prepare("SELECT key, value FROM site_config").all() as { key: string; value: string }[];
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function setSiteConfigKey(key: string, value: string) {
  db.prepare("INSERT OR REPLACE INTO site_config (key, value) VALUES (?, ?)").run(key, value);
}

export function userCount(): number {
  const row = db.prepare("SELECT COUNT(*) as c FROM users").get() as { c: number };
  return row.c;
}

export function adminCount(): number {
  const row = db.prepare("SELECT COUNT(*) as c FROM users WHERE is_admin = 1").get() as { c: number };
  return row.c;
}

export default db;
