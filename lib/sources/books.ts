// Finding and fetching books: Anna's Archive and Library Genesis. Anna's search pages sit behind a bot check
// for scripts and its own downloads need a membership or a countdown, so (as in ComicOrbit) this goes the way
// Anna's itself links to its files:
//   search  Anna's (directly, or through FlareSolverr if one is set) → else Libgen's fiction + non-fiction
//   files   a member key → Anna's fast_download API; otherwise each Libgen mirror in turn (ads.php → get.php)
// Every file is checked against its md5 before it's used, and all of it can go through the VPN proxy.
import fs from "fs";
import path from "path";
import crypto from "crypto";
import { getSiteConfig } from "../db";
import { getText, sourceFetch, BROWSER_UA } from "../sourceFetch";
import { safeDownloadToFile, isSafeExternalUrlResolved } from "../safeUrl";
import { displayAuthor } from "../epub";
import { parseAnnasSearch, parseLibgenBooks, parseLibgenAds, isBotWall, type LgBook } from "./parsers";

export const BOOK_FORMATS = new Set(["epub", "pdf"]);
const MAX_FILE = 2 * 1024 * 1024 * 1024;
const host = (v: string) => v.trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");

export function sourceConfig() {
  const c = getSiteConfig();
  return {
    domain: host(c.ANNAS_DOMAIN || "annas-archive.gl"),
    mirrors: (c.LIBGEN_MIRRORS || "libgen.li,libgen.gl,libgen.vg,libgen.la,libgen.bz").split(/[\s,]+/).map(host).filter(Boolean),
    memberKey: (c.ANNAS_MEMBER_KEY || "").trim(),
    flaresolverr: (c.FLARESOLVERR_URL || "").trim().replace(/\/+$/, ""),
    language: (c.BOOK_LANGUAGE || "English").trim(),
  };
}

export interface BookHit {
  md5: string; title: string; author: string; ext: string; size?: string; language?: string; year?: string;
  publisher?: string; series?: string; pages?: number; isbn?: string; cover?: string;
  /** Other files of the same book (same title, author, format and language) to fall back on. */
  alts: string[];
  via: "annas" | "libgen";
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "");
// The same book in another language is a different book: it must never be the fallback for a failed copy.
const sameBook = (h: { title: string; author: string; ext: string; language?: string }) =>
  `${norm(h.title)}|${norm(displayAuthor(h.author))}|${h.ext}|${norm(h.language ?? "")}`;

/** Groups copies of one book, best first: the wanted language, EPUB before PDF, then the source's order. */
export function rankHits(hits: Omit<BookHit, "alts">[], language: string): BookHit[] {
  const lang = language.toLowerCase();
  const score = (h: Omit<BookHit, "alts">) =>
    (h.language && h.language.toLowerCase().includes(lang) ? 0 : h.language ? 2 : 1) * 10 + (h.ext === "epub" ? 0 : 1);
  const sorted = hits.map((h, i) => ({ h, i })).sort((a, b) => score(a.h) - score(b.h) || a.i - b.i).map((x) => x.h);
  const groups = new Map<string, Omit<BookHit, "alts">[]>();
  for (const h of sorted) groups.set(sameBook(h), [...(groups.get(sameBook(h)) ?? []), h]);
  return [...groups.values()].map(([best, ...rest]) => ({ ...best, author: displayAuthor(best.author), alts: rest.map((r) => r.md5).slice(0, 6) }));
}

async function viaFlareSolverr(endpoint: string, url: string): Promise<string> {
  const res = await fetch(`${endpoint}/v1`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ cmd: "request.get", url, maxTimeout: 60_000 }),
    signal: AbortSignal.timeout(75_000),
  });
  const j = (await res.json()) as { status?: string; message?: string; solution?: { response?: string } };
  if (j.status !== "ok" || !j.solution?.response) throw new Error(`FlareSolverr: ${j.message || res.status}`);
  return j.solution.response;
}

async function searchAnnas(q: string, cfg: ReturnType<typeof sourceConfig>): Promise<Omit<BookHit, "alts">[]> {
  const url = `https://${cfg.domain}/search?q=${encodeURIComponent(q)}&content=book_fiction&content=book_nonfiction&content=book_unknown`;
  let html = "";
  try {
    const r = await getText(url, { timeoutMs: cfg.flaresolverr ? 20_000 : 8_000 });
    html = r.status < 400 ? r.text : "";
  } catch { /* falls through */ }
  if ((!html || isBotWall(html)) && cfg.flaresolverr) html = await viaFlareSolverr(cfg.flaresolverr, url);
  if (!html || isBotWall(html)) throw new Error("bot wall");
  return parseAnnasSearch(html).filter((h) => h.ext && BOOK_FORMATS.has(h.ext)).map((h) => ({
    md5: h.md5, title: h.title, author: h.author ?? "", ext: h.ext!, size: h.size, language: h.language, cover: h.cover, via: "annas" as const,
  }));
}

async function searchLibgen(q: string, cfg: ReturnType<typeof sourceConfig>): Promise<Omit<BookHit, "alts">[]> {
  // Every mirror at once, first good answer wins: one is often slow or down.
  const ask = async (m: string): Promise<LgBook[]> => {
    const url = `https://${m}/index.php?req=${encodeURIComponent(q)}&columns%5B%5D=t&columns%5B%5D=a&columns%5B%5D=s&columns%5B%5D=i&objects%5B%5D=f&objects%5B%5D=e&objects%5B%5D=s&topics%5B%5D=l&topics%5B%5D=f&res=100&filesuns=all`;
    const r = await getText(url, { timeoutMs: 35_000 });
    if (r.status >= 400 || isBotWall(r.text)) throw new Error(`${m} returned ${r.status}`);
    if (!/<table/i.test(r.text)) throw new Error(`${m} sent an unexpected page`);
    return parseLibgenBooks(r.text);
  };
  let all: LgBook[];
  try {
    all = await Promise.any(cfg.mirrors.map(ask));
  } catch (e) {
    const errs = (e as AggregateError).errors?.map((x: Error) => x.message) ?? [];
    throw new Error(`No Libgen mirror answered${errs.length ? ` (${errs.slice(0, 3).join("; ")})` : ""}`);
  }
  return all.filter((h) => BOOK_FORMATS.has(h.ext)).map((h) => ({ ...h, via: "libgen" as const }));
}

/** Search for books (EPUB and PDF only). */
export async function searchBooks(query: string): Promise<BookHit[]> {
  const cfg = sourceConfig();
  let hits: Omit<BookHit, "alts">[] = [];
  try { hits = await searchAnnas(query, cfg); } catch { /* bot wall or down: Libgen has the same files */ }
  if (!hits.length) hits = await searchLibgen(query, cfg);
  return rankHits(hits, cfg.language);
}

function md5File(file: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("md5");
    fs.createReadStream(file).on("data", (c) => h.update(c)).on("end", () => resolve(h.digest("hex"))).on("error", reject);
  });
}

async function* fileLinks(md5: string, cfg: ReturnType<typeof sourceConfig>, signal?: AbortSignal): AsyncGenerator<{ label: string; url: string }> {
  if (cfg.memberKey) {
    try {
      const r = await getText(`https://${cfg.domain}/dyn/api/fast_download.json?md5=${md5}&key=${encodeURIComponent(cfg.memberKey)}`, { signal, timeoutMs: 30_000 });
      const j = JSON.parse(r.text) as { download_url?: string | null; error?: string };
      if (j.download_url) yield { label: "Anna's fast download", url: j.download_url };
      else console.warn("[books] fast_download:", j.error);
    } catch (e) {
      if (signal?.aborted) throw e;
      console.warn("[books] fast_download failed:", (e as Error).message);
    }
  }
  for (const m of cfg.mirrors) {
    let keyed: string | null = null;
    try {
      const r = await getText(`https://${m}/ads.php?md5=${md5}`, { signal, timeoutMs: 25_000 });
      if (r.status < 400 && !isBotWall(r.text)) keyed = parseLibgenAds(r.text);
    } catch (e) {
      if (signal?.aborted) throw e;
    }
    if (keyed) yield { label: m, url: new URL(keyed, `https://${m}/`).toString() };
    yield { label: `${m} (direct)`, url: `https://${m}/get.php?md5=${md5}` };
  }
}

/** Pauses between full passes over the mirrors: Libgen's file server often refuses a file for a while. */
export const RETRY_ROUNDS_MS = [60_000, 180_000];

/**
 * Downloads one book (this file, or another copy of the same book) into `dir`. Returns the file and its
 * format. `onProgress` gets (bytes, total).
 */
export async function fetchBook(md5s: string[], ext: string, dir: string, onProgress: (got: number, total: number) => void, signal?: AbortSignal, rounds = RETRY_ROUNDS_MS): Promise<{ file: string; ext: string }> {
  const cfg = sourceConfig();
  const dest = path.join(dir, `book-${crypto.randomUUID()}`);
  const tried: string[] = [];
  const giveUp = new Set<string>();
  for (let round = 0; round <= rounds.length; round++) {
    if (round > 0) {
      await new Promise((r, j) => {
        const t = setTimeout(r, rounds[round - 1]);
        signal?.addEventListener("abort", () => { clearTimeout(t); j(signal.reason); }, { once: true });
      });
    }
    for (const md5 of md5s.filter((m) => !giveUp.has(m))) for await (const link of fileLinks(md5, cfg, signal)) {
      try {
        if (!(await isSafeExternalUrlResolved(link.url))) throw new Error("disallowed url");
        const r = await safeDownloadToFile(link.url, dest, {
          maxBytes: MAX_FILE, signal, idleMs: 90_000, headers: { "User-Agent": BROWSER_UA },
          onProgress: (got, total) => { if (total) onProgress(got, total); }, fetchImpl: sourceFetch,
        });
        if (r.contentType.startsWith("text/html")) throw new Error("got a web page, not the file");
        const sum = await md5File(dest);
        if (sum !== md5) throw new Error(`the file's checksum doesn't match (${sum})`);
        const got = path.extname(r.fileName).slice(1).toLowerCase();
        return { file: dest, ext: BOOK_FORMATS.has(got) ? got : ext };
      } catch (e) {
        if (signal?.aborted) throw e;
        tried.push(`${md5.slice(0, 6)} ${link.label}: ${(e as Error).message}`);
        fs.rmSync(dest, { force: true });
        if (/checksum|too large/.test((e as Error).message)) giveUp.add(md5);
      }
    }
  }
  throw new Error(`Couldn't get this book from any mirror. Open https://${cfg.domain}/md5/${md5s[0]} in a browser and add it with Upload. (${tried.slice(-3).join("; ")})`);
}
