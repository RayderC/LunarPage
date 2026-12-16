// What the EPUB reader needs to know about a book, worked out once per file version.
import fs from "fs";
import { readEpub, partWeights, type EpubInfo } from "./epub";

export interface ReaderManifest {
  spine: { href: string; linear: boolean }[];
  toc: EpubInfo["toc"];
  weights: number[];
  coverHref: string | null;
}

const cache = new Map<string, { mtime: number; m: ReaderManifest }>();

export async function readerManifest(file: string): Promise<ReaderManifest> {
  const mtime = fs.statSync(file).mtimeMs;
  const hit = cache.get(file);
  if (hit && hit.mtime === mtime) return hit.m;
  const info = await readEpub(file);
  const m: ReaderManifest = {
    spine: info.spine.map((p) => ({ href: p.href, linear: p.linear })),
    toc: info.toc,
    weights: await partWeights(file, info.spine),
    coverHref: info.coverHref,
  };
  cache.set(file, { mtime, m });
  if (cache.size > 30) cache.delete(cache.keys().next().value!);
  return m;
}
