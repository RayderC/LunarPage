// The libraries: folders of books on disk. A scan finds EPUBs and PDFs where they already are, reads their
// details and covers, and keeps the database in step: new files added, changed ones re-read, moved ones
// followed (progress kept), and vanished ones marked missing rather than deleted.
import fs from "fs";
import path from "path";
import { execFile } from "child_process";
import { promisify } from "util";
import db, { COVERS_DIR } from "./db";
import { smallName } from "./smallCover";
import { readEpub, countWords, cleanDate, displayAuthor } from "./epub";
import { readEntry } from "./zip";

const run = promisify(execFile);

export const BOOK_EXT = new Set([".epub", ".pdf"]);

export interface Library { id: number; name: string; path: string }

/** The default library, from BOOKS_DIRECTORY (in Docker, /EBooks), made on first start. */
export function ensureDefaultLibrary(): void {
  const n = (db.prepare("SELECT COUNT(*) n FROM libraries").get() as { n: number }).n;
  if (n > 0) return;
  const dir = process.env.BOOKS_DIRECTORY || "/EBooks";
  db.prepare("INSERT INTO libraries (name, path) VALUES (?, ?)").run("EBooks", path.resolve(dir));
}

export function listLibraries(): Library[] {
  return db.prepare("SELECT id, name, path FROM libraries ORDER BY name").all() as Library[];
}

/** "Fourth Wing by Rebecca Yarros 2022" → title and author, for files with nothing better inside. */
export function parseFileName(file: string): { title: string; author: string; year: string } {
  let base = path.basename(file).replace(/\.(epub|pdf)$/i, "").replace(/_/g, " ").replace(/\s+/g, " ").trim();
  let year = "";
  const y = base.match(/\s(\d{4})$/);
  if (y && +y[1] > 1400 && +y[1] <= new Date().getFullYear() + 1) { year = y[1]; base = base.slice(0, -5).trim(); }
  const by = base.match(/^(.+?)\s+by\s+(.+)$/i);
  if (by) return { title: by[1].trim(), author: displayAuthor(by[2].trim()), year };
  const dash = base.match(/^(.+?)\s+-\s+(.+)$/);
  if (dash && dash[1].split(" ").length <= 4 && /^[A-Z]/.test(dash[1])) return { title: dash[2].trim(), author: displayAuthor(dash[1].trim()), year };
  // Lower-case file names ("welding_book") read better with capitals.
  const title = base === base.toLowerCase() ? base.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : base;
  return { title, author: "", year };
}

function walk(dir: string, out: string[] = []): string[] {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue; // .lunarpage-work and friends
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else if (e.isFile() && BOOK_EXT.has(path.extname(e.name).toLowerCase())) out.push(full);
  }
  return out;
}

const hasTool = new Map<string, boolean>();
async function tool(name: string, args: string[], timeout = 30_000): Promise<string | null> {
  if (hasTool.get(name) === false) return null;
  try {
    const { stdout } = await run(name, args, { timeout, maxBuffer: 8 * 1024 * 1024 });
    hasTool.set(name, true);
    return stdout;
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") hasTool.set(name, false);
    return null;
  }
}

/** A folder name that's a person ("Thomas E. Proctor"), not a topic ("Calisthenics") or the library itself. */
function folderLooksLikeAuthor(folder: string, title: string): boolean {
  if (!folder || /^e?books$/i.test(folder)) return false;
  const words = folder.split(/\s+/);
  if (words.length < 2 || words.length > 5) return false;
  return !title.toLowerCase().includes(folder.toLowerCase());
}

interface Details {
  title: string; author: string; series: string; seriesIndex: number | null; description: string;
  publisher: string; published: string; language: string; isbn: string; tags: string[];
  parts: number; words: number; cover: { data: Buffer; ext: string } | null;
}

async function readDetails(file: string): Promise<Details> {
  const fromName = parseFileName(file);
  const folderAuthor = path.basename(path.dirname(file));
  if (file.toLowerCase().endsWith(".epub")) {
    const e = await readEpub(file);
    let cover: Details["cover"] = null;
    if (e.coverHref) {
      const data = await readEntry(file, e.coverHref, 20 * 1024 * 1024).catch(() => null);
      if (data) cover = { data, ext: path.extname(e.coverHref).toLowerCase() || ".jpg" };
    }
    return {
      title: e.title || fromName.title, author: e.author || fromName.author, series: e.series, seriesIndex: e.seriesIndex,
      description: e.description, publisher: e.publisher, published: e.published || fromName.year, language: e.language,
      isbn: e.isbn, tags: e.tags, parts: e.spine.length, words: await countWords(file, e.spine), cover,
    };
  }
  // PDF: poppler's pdfinfo for the details and page count, pdftoppm for a cover from page 1 (both in the
  // Docker image). Without them, the file name has to do.
  const info = await tool("pdfinfo", [file]);
  const field = (k: string) => info?.match(new RegExp(`^${k}:\\s*(.+)$`, "m"))?.[1]?.trim() ?? "";
  const pages = parseInt(field("Pages")) || 0;
  let cover: Details["cover"] = null;
  const tmp = path.join(COVERS_DIR, `.pdf-${process.pid}-${Date.now()}`);
  fs.mkdirSync(COVERS_DIR, { recursive: true });
  if (await tool("pdftoppm", ["-f", "1", "-l", "1", "-scale-to", "600", "-jpeg", "-singlefile", file, tmp], 60_000) !== null) {
    try { cover = { data: fs.readFileSync(tmp + ".jpg"), ext: ".jpg" }; } catch { /* no cover */ }
    fs.rmSync(tmp + ".jpg", { force: true });
  }
  const metaTitle = field("Title");
  const metaAuthor = field("Author");
  // PDF metadata is often junk ("Microsoft Word - draft3.docx"), so only trust a title that looks like one.
  const goodTitle = metaTitle && !/\.(docx?|indd|pdf|qxd)$|^untitled$|microsoft/i.test(metaTitle) ? metaTitle : "";
  return {
    title: goodTitle || fromName.title,
    author: displayAuthor(metaAuthor) || fromName.author || (folderLooksLikeAuthor(folderAuthor, fromName.title) ? folderAuthor : ""),
    series: "", seriesIndex: null, description: field("Subject"), publisher: "", published: cleanDate(field("CreationDate").replace(/^\w{3} (\w{3}) +\d+ [\d:]+ (\d{4}).*$/, "$2")) || fromName.year,
    language: "", isbn: "", tags: [], parts: pages, words: pages * 300, cover,
  };
}

/** Saves a cover image for a book and records it. */
export function saveCover(bookId: number, data: Buffer, ext: string) {
  fs.mkdirSync(COVERS_DIR, { recursive: true });
  const safeExt = [".jpg", ".jpeg", ".png", ".gif", ".webp"].includes(ext) ? ext : ".jpg";
  const old = (db.prepare("SELECT cover FROM books WHERE id = ?").get(bookId) as { cover: string } | undefined)?.cover;
  const name = `${bookId}${safeExt}`;
  fs.writeFileSync(path.join(COVERS_DIR, name), data);
  if (old && old !== name) fs.rmSync(path.join(COVERS_DIR, path.basename(old)), { force: true });
  if (old) fs.rmSync(path.join(COVERS_DIR, smallName(path.basename(old))), { force: true });
  db.prepare("UPDATE books SET cover = ?, cover_at = ? WHERE id = ?").run(name, Date.now(), bookId);
}

function setTags(bookId: number, tags: string[]) {
  db.prepare("DELETE FROM book_tags WHERE book_id = ?").run(bookId);
  const ins = db.prepare("INSERT OR IGNORE INTO book_tags (book_id, tag) VALUES (?, ?)");
  for (const t of tags) ins.run(bookId, t);
}

/** Reads one file into the library (new, or re-read after it changed). Returns the book's id. */
export async function importFile(libraryId: number, file: string, extra: { source?: string; sourceUrl?: string } = {}): Promise<number> {
  const st = fs.statSync(file);
  const d = await readDetails(file);
  const format = path.extname(file).slice(1).toLowerCase();
  const existing = db.prepare("SELECT id, edited FROM books WHERE file_path = ?").get(file) as { id: number; edited: number } | undefined;

  // A file that moved: same size and title as a book whose file has gone missing. Keep that book (and
  // everyone's progress in it) and point it at the new place.
  const moved = existing ? undefined : db.prepare("SELECT id, edited FROM books WHERE missing = 1 AND file_size = ? AND title = ? LIMIT 1").get(st.size, d.title) as { id: number; edited: number } | undefined;
  const row = existing ?? moved;

  if (row) {
    db.prepare("UPDATE books SET file_path = ?, library_id = ?, format = ?, file_size = ?, file_mtime = ?, parts = ?, words = ?, missing = 0, updated_at = datetime('now') WHERE id = ?")
      .run(file, libraryId, format, st.size, Math.floor(st.mtimeMs), d.parts, d.words, row.id);
    if (!row.edited) {
      db.prepare(`UPDATE books SET title = ?, author = ?, series = ?, series_index = ?, description = ?, publisher = ?, published = ?, language = ?, isbn = ? WHERE id = ?`)
        .run(d.title, d.author, d.series, d.seriesIndex, d.description, d.publisher, d.published, d.language, d.isbn, row.id);
      setTags(row.id, d.tags);
      if (d.cover) saveCover(row.id, d.cover.data, d.cover.ext);
    }
    return row.id;
  }

  const info = db.prepare(`
    INSERT INTO books (library_id, file_path, format, title, author, series, series_index, description, publisher, published,
                       language, isbn, file_size, file_mtime, parts, words, source, source_url)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(libraryId, file, format, d.title, d.author, d.series, d.seriesIndex, d.description, d.publisher, d.published,
    d.language, d.isbn, st.size, Math.floor(st.mtimeMs), d.parts, d.words, extra.source ?? "", extra.sourceUrl ?? "");
  const id = Number(info.lastInsertRowid);
  setTags(id, d.tags);
  if (d.cover) saveCover(id, d.cover.data, d.cover.ext);
  return id;
}

export interface ScanResult { added: number; updated: number; missing: number; errors: { file: string; error: string }[] }

let scanning: Promise<ScanResult> | null = null;

/** Scans every library (one scan at a time; a second call waits for the running one). */
export function scanAll(): Promise<ScanResult> {
  if (scanning) return scanning;
  scanning = (async () => {
    const total: ScanResult = { added: 0, updated: 0, missing: 0, errors: [] };
    for (const lib of listLibraries()) {
      const r = await scanLibrary(lib);
      total.added += r.added; total.updated += r.updated; total.missing += r.missing; total.errors.push(...r.errors);
    }
    return total;
  })().finally(() => { scanning = null; });
  return scanning;
}

export const isScanning = () => scanning !== null;

async function scanLibrary(lib: Library): Promise<ScanResult> {
  const out: ScanResult = { added: 0, updated: 0, missing: 0, errors: [] };
  if (!fs.existsSync(lib.path)) {
    console.warn(`[scan] ${lib.name}: ${lib.path} isn't there; leaving its books as they are`);
    return out;
  }
  const files = walk(lib.path);
  const known = new Map((db.prepare("SELECT id, file_path, file_size, file_mtime, missing FROM books WHERE library_id = ?").all(lib.id) as
    { id: number; file_path: string; file_size: number; file_mtime: number; missing: number }[]).map((b) => [b.file_path, b]));

  const seen = new Set<string>();
  // Gone first, so a file that moved within the scan is recognised as the missing book.
  const present = new Set(files);
  for (const b of known.values()) {
    if (!present.has(b.file_path) && !b.missing) {
      db.prepare("UPDATE books SET missing = 1 WHERE id = ?").run(b.id);
      out.missing++;
    }
  }
  for (const file of files) {
    seen.add(file);
    const k = known.get(file);
    let st: fs.Stats;
    try { st = fs.statSync(file); } catch { continue; }
    if (k && !k.missing && k.file_size === st.size && k.file_mtime === Math.floor(st.mtimeMs)) continue;
    try {
      await importFile(lib.id, file);
      if (k) out.updated++; else out.added++;
    } catch (e) {
      out.errors.push({ file: path.relative(lib.path, file), error: (e as Error).message });
    }
  }
  if (out.added || out.updated || out.missing || out.errors.length) {
    console.log(`[scan] ${lib.name}: ${out.added} new, ${out.updated} changed, ${out.missing} missing, ${out.errors.length} unreadable`);
  }
  return out;
}

/** The folder a new book goes in: <library>/<Author>/, made if needed. */
export function folderFor(lib: Library, author: string): string {
  const name = sanitize(author) || "Unknown Author";
  const dir = path.join(lib.path, name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

/** "Title by Author.epub", the naming the library already uses, without clobbering an existing file. */
export function fileNameFor(dir: string, title: string, author: string, ext: string): string {
  const base = sanitize(author ? `${title} by ${author}` : title) || "Untitled";
  let name = `${base}${ext}`;
  for (let n = 2; fs.existsSync(path.join(dir, name)); n++) name = `${base} (${n})${ext}`;
  return path.join(dir, name);
}

function sanitize(s: string): string {
  return s.replace(/[\x00-\x1f]/g, "").replace(/[<>:"/\\|?*]/g, " ").replace(/\.\.+/g, ".").replace(/\s+/g, " ").replace(/^[.\s]+|[.\s]+$/g, "").slice(0, 150);
}
