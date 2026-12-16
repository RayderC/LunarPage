// Putting a new book file (an upload or a download) into a library: work out its title and author, move it
// to <library>/<Author>/<Title> by <Author>.<ext>, and read it in. Also the scratch and upload folders.
import fs from "fs";
import path from "path";
import db from "./db";
import { readEpub } from "./epub";
import { folderFor, fileNameFor, importFile, listLibraries, parseFileName, type Library } from "./library";
import { createStage } from "./uploadStage";

/** Scratch space, inside the first library so finished files are moved on the same disk, not copied. */
export function workRoot(): string {
  const lib = listLibraries()[0];
  const dir = path.join(lib ? lib.path : process.env.BOOKS_DIRECTORY || "/EBooks", ".lunarpage-work");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

let stage: ReturnType<typeof createStage> | null = null;
let stageFor = "";
export function uploadStage() {
  const lib = listLibraries()[0];
  const dir = path.join(lib ? lib.path : process.env.BOOKS_DIRECTORY || "/EBooks", ".lunarpage-uploads");
  if (!stage || stageFor !== dir) { stage = createStage(dir); stageFor = dir; }
  return stage;
}

/** Throws away scratch files left by a crash. */
export function purgeWork(now = Date.now()) {
  const dir = workRoot();
  for (const n of fs.readdirSync(dir)) {
    const f = path.join(dir, n);
    try { if (now - fs.statSync(f).mtimeMs > 6 * 60 * 60 * 1000) fs.rmSync(f, { recursive: true, force: true }); } catch { /* gone */ }
  }
}

export const ACCEPTED = /\.(epub|pdf)$/i;

/** What a file says it is: EPUB metadata, or else the file name. */
export async function peek(file: string, nameHint: string): Promise<{ title: string; author: string; format: "epub" | "pdf" }> {
  const fromName = parseFileName(nameHint);
  const isEpub = /\.epub$/i.test(nameHint);
  if (isEpub) {
    const e = await readEpub(file); // throws for a file that isn't a real EPUB
    return { title: e.title || fromName.title, author: e.author || fromName.author, format: "epub" };
  }
  const head = Buffer.alloc(5);
  const fd = fs.openSync(file, "r");
  try { fs.readSync(fd, head, 0, 5, 0); } finally { fs.closeSync(fd); }
  if (head.toString("latin1") !== "%PDF-") throw new Error("That file isn't a PDF");
  return { title: fromName.title, author: fromName.author, format: "pdf" };
}

export function libraryById(id?: number | null): Library {
  const libs = listLibraries();
  const lib = (id != null && libs.find((l) => l.id === id)) || libs[0];
  if (!lib) throw new Error("There's no library to put books in. Add one in Admin.");
  return lib;
}

/**
 * Moves `file` into the library and reads it in. `title`/`author` override what the file says.
 * Returns the new (or matching existing) book's id.
 */
export async function addBookFile(file: string, nameHint: string, opts: {
  libraryId?: number | null; title?: string; author?: string; source?: string; sourceUrl?: string;
} = {}): Promise<{ id: number; duplicate: boolean }> {
  const info = await peek(file, nameHint);
  const lib = libraryById(opts.libraryId);
  const title = (opts.title || info.title).trim() || "Untitled";
  const author = (opts.author || info.author).trim();

  // The same file already in the library: don't make a second copy.
  const size = fs.statSync(file).size;
  const dup = db.prepare("SELECT id FROM books WHERE file_size = ? AND LOWER(title) = LOWER(?) AND missing = 0").get(size, title) as { id: number } | undefined;
  if (dup) { fs.rmSync(file, { force: true }); return { id: dup.id, duplicate: true }; }

  const dest = fileNameFor(folderFor(lib, author), title, author, `.${info.format}`);
  try { fs.renameSync(file, dest); } catch { fs.copyFileSync(file, dest); fs.rmSync(file, { force: true }); }
  const id = await importFile(lib.id, dest, { source: opts.source, sourceUrl: opts.sourceUrl });
  if (opts.title || opts.author) {
    db.prepare("UPDATE books SET title = ?, author = ?, edited = 1 WHERE id = ?").run(title, author, id);
  }
  return { id, duplicate: false };
}
