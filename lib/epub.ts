// What's inside an EPUB: its details (title, author, series …), its reading order (spine), its table of
// contents and its cover. EPUB 2 and 3 both: OPF metadata, NCX or nav document, calibre series tags.
import path from "path";
import * as cheerio from "cheerio";
import { readText, zipIndex, findEntry } from "./zip";

export interface EpubPart { href: string; type: string; linear: boolean }
export interface TocItem { title: string; href: string; part: number; children: TocItem[] }
export interface EpubInfo {
  title: string;
  author: string;
  authors: string[];
  series: string;
  seriesIndex: number | null;
  description: string;
  publisher: string;
  published: string;
  language: string;
  isbn: string;
  tags: string[];
  coverHref: string | null;
  /** Folder of the OPF inside the zip; hrefs below are already resolved against it. */
  base: string;
  spine: EpubPart[];
  toc: TocItem[];
}

/** Resolves an href found in `fromFile` to a full name inside the zip, dropping any #fragment. */
export function resolveHref(fromFile: string, href: string): string {
  const clean = decodeURIComponentSafe(href.split("#")[0]);
  if (!clean) return fromFile;
  return path.posix.normalize(path.posix.join(path.posix.dirname(fromFile), clean)).replace(/^(\.\.\/)+/, "").replace(/^\//, "");
}

function decodeURIComponentSafe(s: string) {
  try { return decodeURIComponent(s); } catch { return s; }
}

const text = (s: string | undefined | null) => (s ?? "").replace(/\s+/g, " ").trim();

/** Strips HTML from descriptions that come as markup (calibre stores them that way). */
export function plainDescription(s: string): string {
  if (!/[<&]/.test(s)) return s.trim();
  const $ = cheerio.load(`<div>${s}</div>`);
  $("br").replaceWith("\n");
  $("p, div, li").each((_, el) => { $(el).append("\n"); });
  return $("div").first().text().replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
}

/** A publication date, or "" when it's a placeholder like 0101-01-01. */
export function cleanDate(s: string): string {
  const m = s.match(/^(\d{4})(-\d{2})?(-\d{2})?/);
  if (!m || +m[1] < 1400 || +m[1] > new Date().getFullYear() + 2) return "";
  return m[0];
}

/** For grouping: "R.F. Kuang", "R. F. Kuang" and "RF Kuang" are the same person. */
export function authorKey(name: string): string {
  return name.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "");
}

/** "Yarros, Rebecca" → "Rebecca Yarros". */
export function displayAuthor(name: string): string {
  const n = text(name.replace(/\s*\[[^\]]*\]\s*$/, ""));
  const m = n.match(/^([^,]+),\s*([^,]+)$/);
  return m && !/\b(jr|sr|ii|iii|inc|ltd)\.?$/i.test(m[2]) ? `${m[2]} ${m[1]}` : n;
}

export async function readEpub(file: string): Promise<EpubInfo> {
  const idx = await zipIndex(file);
  const container = await readText(file, "META-INF/container.xml");
  let opfPath = "";
  if (container) {
    const $c = cheerio.load(container, { xml: true });
    opfPath = $c("rootfile").first().attr("full-path") ?? "";
  }
  if (!opfPath || !findEntry(idx, opfPath)) {
    opfPath = [...idx.entries.keys()].find((k) => k.toLowerCase().endsWith(".opf")) ?? "";
  }
  if (!opfPath) throw new Error("This EPUB has no package file (OPF), so it can't be read");
  opfPath = findEntry(idx, opfPath)!.fileName;
  const opf = (await readText(file, opfPath))!;
  const $ = cheerio.load(opf, { xml: { xmlMode: true, lowerCaseTags: false } });
  const base = path.posix.dirname(opfPath) === "." ? "" : path.posix.dirname(opfPath);

  // Namespaced tags: cheerio in xml mode keeps the prefix, and the prefix varies (dc:, opf:, none).
  const meta = (local: string) => $("metadata, opf\\:metadata").first().find("*").filter((_, el) => {
    const name = (el as { tagName?: string }).tagName ?? "";
    return name === local || name.endsWith(":" + local);
  });

  const manifest = new Map<string, { href: string; type: string; props: string }>();
  $("manifest > item, opf\\:manifest > opf\\:item").each((_, el) => {
    const a = $(el);
    const id = a.attr("id");
    const href = a.attr("href");
    if (id && href) manifest.set(id, { href: resolveHref(opfPath, href), type: a.attr("media-type") ?? "", props: a.attr("properties") ?? "" });
  });

  const spine: EpubPart[] = [];
  const spineEl = $("spine, opf\\:spine").first();
  spineEl.find("itemref, opf\\:itemref").each((_, el) => {
    const it = manifest.get($(el).attr("idref") ?? "");
    if (it) spine.push({ href: it.href, type: it.type, linear: $(el).attr("linear") !== "no" });
  });

  // Authors: dc:creator with role aut (or no role).
  const creators: string[] = [];
  meta("creator").each((_, el) => {
    const role = $(el).attr("opf:role") ?? $(el).attr("role") ?? "";
    const id = $(el).attr("id");
    const refined = id ? $(`meta[refines="#${id}"][property="role"]`).text() : "";
    const r = role || refined;
    if (!r || r === "aut") creators.push(displayAuthor($(el).text()));
  });

  const metaContent = (name: string) => $(`meta[name="${name}"]`).attr("content") ?? "";
  let series = metaContent("calibre:series");
  let seriesIndex: number | null = parseFloat(metaContent("calibre:series_index"));
  if (!series) {
    const coll = $('meta[property="belongs-to-collection"]').first();
    series = text(coll.text());
    const id = coll.attr("id");
    if (id) seriesIndex = parseFloat($(`meta[refines="#${id}"][property="group-position"]`).text());
  }
  if (!Number.isFinite(seriesIndex)) seriesIndex = null;

  const identifiers: string[] = [];
  meta("identifier").each((_, el) => { identifiers.push(text($(el).text())); });
  const isbn = identifiers.map((s) => s.replace(/^urn:isbn:/i, "").replace(/[-\s]/g, "")).find((s) => /^(97[89])?\d{9}[\dX]$/i.test(s)) ?? "";

  // Cover: EPUB 3 cover-image, then EPUB 2 <meta name="cover">, then the guide, then a file named cover.
  let coverHref: string | null = null;
  for (const it of manifest.values()) if (/\bcover-image\b/.test(it.props)) coverHref = it.href;
  if (!coverHref) {
    const id = metaContent("cover");
    const it = manifest.get(id) ?? [...manifest.values()].find((m) => m.href.endsWith("/" + id) || m.href === id);
    if (it && it.type.startsWith("image/")) coverHref = it.href;
  }
  if (!coverHref) {
    const g = $('guide > reference[type="cover"], opf\\:guide > opf\\:reference[type="cover"]').attr("href");
    if (g) {
      const h = resolveHref(opfPath, g);
      if (/\.(jpe?g|png|gif|webp)$/i.test(h)) coverHref = h;
      else {
        // A cover page: use the first picture on it.
        const page = await readText(file, h).catch(() => null);
        const src = page && cheerio.load(page)("img, image").first();
        const s = src && (src.attr("src") ?? src.attr("xlink:href") ?? src.attr("href"));
        if (s) coverHref = resolveHref(h, s);
      }
    }
  }
  if (!coverHref) {
    const it = [...manifest.values()].find((m) => m.type.startsWith("image/") && /cover/i.test(m.href));
    coverHref = it?.href ?? null;
  }

  const tags = new Set<string>();
  meta("subject").each((_, el) => {
    for (const t of text($(el).text()).split(/\s*[;/]\s*/)) if (t && t.length <= 40) tags.add(t);
  });

  const partOf = new Map(spine.map((p, i) => [p.href, i]));
  const toc = await readToc(file, $, manifest, spineEl.attr("toc"), partOf);

  return {
    title: text(meta("title").first().text()) || path.basename(file).replace(/\.epub$/i, ""),
    author: creators[0] ?? "",
    authors: creators,
    series: text(series),
    seriesIndex,
    description: plainDescription(meta("description").first().text()),
    publisher: text(meta("publisher").first().text()),
    published: cleanDate(text(meta("date").first().text())),
    language: text(meta("language").first().text()),
    isbn,
    tags: [...tags].slice(0, 12),
    coverHref,
    base,
    spine,
    toc,
  };
}

async function readToc(
  file: string,
  $: cheerio.CheerioAPI,
  manifest: Map<string, { href: string; type: string; props: string }>,
  ncxId: string | undefined,
  partOf: Map<string, number>,
): Promise<TocItem[]> {
  const partFor = (href: string) => partOf.get(href.split("#")[0]) ?? -1;

  // EPUB 3 nav document.
  const nav = [...manifest.values()].find((m) => /\bnav\b/.test(m.props));
  if (nav) {
    const html = await readText(file, nav.href).catch(() => null);
    if (html) {
      const $n = cheerio.load(html, { xml: { xmlMode: true } });
      let navEl = $n("nav").filter((_, el) => /\btoc\b/.test($n(el).attr("epub:type") ?? "")).first();
      if (!navEl.length) navEl = $n("nav").first();
      const walk = (ol: ReturnType<typeof $n>): TocItem[] =>
        ol.children("li").toArray().map((li) => {
          const a = $n(li).children("a, span").first();
          const href = a.attr("href") ? resolveHref(nav.href, a.attr("href")!) + (a.attr("href")!.includes("#") ? "#" + a.attr("href")!.split("#")[1] : "") : "";
          return { title: text(a.text()) || "Untitled", href, part: href ? partFor(href) : -1, children: walk($n(li).children("ol").first()) };
        });
      const items = walk(navEl.children("ol").first());
      if (items.length) return items;
    }
  }

  // EPUB 2 NCX.
  const ncx = (ncxId && manifest.get(ncxId)) || [...manifest.values()].find((m) => m.type === "application/x-dtbncx+xml");
  if (ncx) {
    const xml = await readText(file, ncx.href).catch(() => null);
    if (xml) {
      const $x = cheerio.load(xml, { xml: true });
      const walk = (parent: ReturnType<typeof $x>): TocItem[] =>
        parent.children("navPoint").toArray().map((np) => {
          const src = $x(np).children("content").attr("src") ?? "";
          const href = src ? resolveHref(ncx.href, src) + (src.includes("#") ? "#" + src.split("#")[1] : "") : "";
          return { title: text($x(np).children("navLabel").first().text()) || "Untitled", href, part: href ? partFor(href) : -1, children: walk($x(np)) };
        });
      return walk($x("navMap").first());
    }
  }
  return [];
}

/** Rough word count of the whole book, from the text of each part. */
export async function countWords(file: string, spine: EpubPart[]): Promise<number> {
  let words = 0;
  for (const p of spine) {
    const html = await readText(file, p.href).catch(() => null);
    if (!html) continue;
    const body = html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/gi, " ");
    words += body.split(/\s+/).filter((w) => /\w/.test(w)).length;
  }
  return words;
}

/** Words in each part, so the reader can turn a position into a percent of the whole book. */
export async function partWeights(file: string, spine: EpubPart[]): Promise<number[]> {
  const out: number[] = [];
  for (const p of spine) {
    const html = await readText(file, p.href).catch(() => null);
    out.push(html ? Math.max(1, html.replace(/<[^>]+>/g, " ").split(/\s+/).filter(Boolean).length) : 1);
  }
  return out;
}
