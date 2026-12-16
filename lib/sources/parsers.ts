// Page parsers for the book sources, kept apart from the network code so they can be tested against saved
// copies of the pages (tests/fixtures). When a site changes its layout, the tests fail first.
import * as cheerio from "cheerio";

const clean = (s: string) => s.replace(/\s+/g, " ").replace(/[–—]/g, "-").trim();

export interface LgBook {
  md5: string; title: string; author: string; series?: string; publisher?: string; year?: string;
  language?: string; pages?: number; size?: string; ext: string; isbn?: string;
}

/** Library Genesis (libgen.li-style) search results: one row per file. */
export function parseLibgenBooks(html: string): LgBook[] {
  const $ = cheerio.load(html);
  const out: LgBook[] = [];
  const seen = new Set<string>();
  $("tr").each((_, tr) => {
    const $tr = $(tr);
    const tds = $tr.children("td");
    if (tds.length < 8) return;
    const md5 = ($tr.html() || "").match(/md5[=/]([0-9a-fA-F]{32})/)?.[1]?.toLowerCase();
    if (!md5 || seen.has(md5)) return;
    seen.add(md5);
    const first = tds.eq(0);
    // The title is the first edition link; a second one holds the ISBNs (in green). Edition notes in <i> go.
    let title = "";
    let isbn = "";
    first.find("a[href*='edition.php']").each((__, a) => {
      const $a = $(a).clone();
      const t = clean($a.text());
      if (/^[\d\sX;-]+$/.test(t)) { isbn ||= t.split(";").map((x) => x.trim()).find((x) => x.length === 13) ?? t.split(";")[0].trim(); return; }
      if (!title) { $a.find("i").remove(); title = clean($a.text()); }
    });
    const bold = clean(first.find("b").first().text());
    const year = clean(tds.eq(3).text()).match(/\d{4}/)?.[0];
    out.push({
      md5,
      title: title || bold || md5,
      author: clean(tds.eq(1).text()).split(/\s*;\s*/)[0],
      series: bold && bold.toLowerCase() !== title.toLowerCase() ? bold : undefined,
      publisher: clean(tds.eq(2).text()) || undefined,
      year,
      language: clean(tds.eq(4).text()) || undefined,
      pages: Number(clean(tds.eq(5).text())) || undefined,
      size: clean(tds.eq(6).text()) || undefined,
      ext: clean(tds.eq(7).text()).toLowerCase(),
      isbn: isbn || undefined,
    });
  });
  return out;
}

/** The keyed get.php link on a Libgen ads.php page. */
export function parseLibgenAds(html: string): string | null {
  const $ = cheerio.load(html);
  const href = $("a[href*='get.php?md5=']").first().attr("href");
  return href ? href.replace(/&amp;/g, "&") : null;
}

/** True for a DDoS-Guard / Cloudflare check page instead of real content. */
export function isBotWall(html: string): boolean {
  return /<title>\s*(DDoS-Guard|Just a moment|Attention Required)/i.test(html) || /ddos-guard\/js-challenge|cf-chl-|challenge-platform/i.test(html.slice(0, 5000));
}

export interface AaHit { md5: string; title: string; ext?: string; size?: string; language?: string; meta: string; cover?: string; author?: string }

/** Results on Anna's search page: every link to /md5/<hash>, with the line under it (language, format, size...). */
export function parseAnnasSearch(html: string): AaHit[] {
  const $ = cheerio.load(html);
  const out: AaHit[] = [];
  const seen = new Set<string>();
  $("a[href*='/md5/']").each((_, a) => {
    const href = $(a).attr("href") || "";
    const md5 = href.match(/\/md5\/([0-9a-f]{32})/i)?.[1]?.toLowerCase();
    if (!md5 || seen.has(md5)) return;
    let box = $(a);
    for (let i = 0; i < 4 && !box.find("h3, .js-vim-focus, div").length; i++) box = box.parent();
    const title = clean(box.find("h3").first().text() || $(a).attr("title") || $(a).text());
    if (!title) return;
    seen.add(md5);
    const meta = clean(box.text().replace(title, " "));
    out.push({
      md5, title,
      ext: meta.match(/(?:^|[\s,.])\.?(epub|pdf|mobi|azw3|fb2|cbz|cbr)\b/i)?.[1]?.toLowerCase(),
      size: meta.match(/([\d.]+\s?[KMG]B)\b/)?.[1],
      language: meta.match(/\b(English|French|German|Spanish|Italian|Portuguese|Dutch|Russian|Polish|Indonesian|Turkish|Chinese|Japanese)\b/)?.[1],
      meta: meta.slice(0, 300),
      cover: box.find("img").first().attr("src") || undefined,
      author: clean(box.find("div.italic, .italic").first().text()) || undefined,
    });
  });
  return out;
}
