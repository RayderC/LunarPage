// Reading single files out of a zip (an EPUB is a zip) without unpacking it. The list of entries is
// remembered per file and mtime, so a reader asking for one page's images doesn't re-read the index.
import fs from "fs";
import yauzl from "yauzl";

export interface ZipIndex {
  file: string;
  mtime: number;
  entries: Map<string, yauzl.Entry>;
}

const cache = new Map<string, ZipIndex>();
const MAX_CACHED = 40;

function openZip(file: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(file, { lazyEntries: true, autoClose: false, decodeStrings: true, strictFileNames: false }, (err, zf) => {
      if (err || !zf) reject(err ?? new Error("Couldn't open the file as a zip"));
      else resolve(zf);
    });
  });
}

/** Every entry in the zip, by its name. */
export async function zipIndex(file: string): Promise<ZipIndex> {
  const mtime = fs.statSync(file).mtimeMs;
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) {
    cache.delete(file); cache.set(file, hit); // most recently used last
    return hit;
  }
  const zf = await openZip(file);
  const entries = new Map<string, yauzl.Entry>();
  await new Promise<void>((resolve, reject) => {
    zf.on("entry", (e: yauzl.Entry) => { if (!e.fileName.endsWith("/")) entries.set(e.fileName, e); zf.readEntry(); });
    zf.on("end", () => resolve());
    zf.on("error", reject);
    zf.readEntry();
  });
  zf.close();
  const idx = { file, mtime, entries };
  cache.set(file, idx);
  while (cache.size > MAX_CACHED) cache.delete(cache.keys().next().value!);
  return idx;
}

/** Finds an entry by name, ignoring case if there's no exact match (some EPUBs get the case wrong). */
export function findEntry(idx: ZipIndex, name: string): yauzl.Entry | undefined {
  const exact = idx.entries.get(name);
  if (exact) return exact;
  const lower = name.toLowerCase();
  for (const [k, v] of idx.entries) if (k.toLowerCase() === lower) return v;
  return undefined;
}

/** One file's bytes. Refuses entries bigger than `max`, so a hostile zip can't fill memory. */
export async function readEntry(file: string, name: string, max = 64 * 1024 * 1024): Promise<Buffer | null> {
  const idx = await zipIndex(file);
  const entry = findEntry(idx, name);
  if (!entry) return null;
  if (entry.uncompressedSize > max) throw new Error(`${name} is too big`);
  const zf = await openZip(file);
  try {
    return await new Promise<Buffer>((resolve, reject) => {
      zf.openReadStream(entry, (err, stream) => {
        if (err || !stream) return reject(err ?? new Error("Couldn't read " + name));
        const chunks: Buffer[] = [];
        let size = 0;
        stream.on("data", (c: Buffer) => {
          size += c.length;
          if (size > max) { stream.destroy(new Error(`${name} is too big`)); return; }
          chunks.push(c);
        });
        stream.on("end", () => resolve(Buffer.concat(chunks)));
        stream.on("error", reject);
      });
    });
  } finally {
    zf.close();
  }
}

export async function readText(file: string, name: string): Promise<string | null> {
  const b = await readEntry(file, name);
  return b ? b.toString("utf8").replace(/^\uFEFF/, "") : null;
}
