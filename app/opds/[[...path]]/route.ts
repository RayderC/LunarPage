// The OPDS catalog for reading apps. Two ways in:
//   /opds/…            HTTP Basic: your username and your OPDS key (or your password, if you have one)
//   /opds/k/<key>/…    the key in the address, for apps that can't do Basic
// Feeds: (root) · new · reading · want · all · authors · author/<name> · series · series/<name> · shelves ·
// shelf/<id> · search?q= · opensearch.xml · book/<id>/file · book/<id>/cover
import path from "path";
import db, { COVERS_DIR } from "@/lib/db";
import { authenticateBasic, userForOpdsKey, BASIC_CHALLENGE, type BasicAuthUser } from "@/lib/basicAuth";
import { headerIp } from "@/lib/clientIp";
import { listBooks, listAuthors, listSeries, type BookCard, type BookFilter, type Sort } from "@/lib/books";
import { bookFor } from "@/lib/access";
import { feedToXml, escapeXml, nowIso, OPDS_ACQUISITION_TYPE, OPDS_NAVIGATION_TYPE, EPUB_MIME, PDF_MIME, type OpdsEntry } from "@/lib/opds";
import { sendFile } from "@/lib/sendFile";

export const runtime = "nodejs";
const PAGE = 50;

const xml = (body: string, type = "application/atom+xml;charset=utf-8") => new Response(body, { headers: { "Content-Type": type, "Cache-Control": "private, no-cache" } });

export async function GET(req: Request, ctx: { params: Promise<{ path?: string[] }> }) {
  const segs = ((await ctx.params).path ?? []).map(decodeURIComponent);
  let user: BasicAuthUser | null = null;
  let base = "/opds";
  if (segs[0] === "k" && segs[1]) {
    user = userForOpdsKey(segs[1], headerIp((n) => req.headers.get(n)));
    base = `/opds/k/${encodeURIComponent(segs[1])}`;
    segs.splice(0, 2);
  } else {
    user = await authenticateBasic(req);
  }
  if (!user) return new Response("Sign in with your LunarPage username and OPDS key (Settings → Reading apps).", { status: 401, headers: { "WWW-Authenticate": BASIC_CHALLENGE } });

  const url = new URL(req.url);
  const pageNo = Math.max(0, Number(url.searchParams.get("page")) || 0);
  const at = (...p: string[]) => `${base}/${p.map(encodeURIComponent).join("/")}`;
  const nav = (id: string, title: string, href: string, summary?: string): OpdsEntry => ({ id: `lunarpage:${id}`, title, updated: nowIso(), summary, links: [{ rel: "subsection", href, type: OPDS_NAVIGATION_TYPE }] });
  const navAcq = (id: string, title: string, href: string, summary?: string): OpdsEntry => ({ id: `lunarpage:${id}`, title, updated: nowIso(), summary, links: [{ rel: "subsection", href, type: OPDS_ACQUISITION_TYPE }] });
  const bookEntry = (b: BookCard): OpdsEntry => {
    const full = db.prepare("SELECT description, updated_at FROM books WHERE id = ?").get(b.id) as { description: string; updated_at: string };
    const links = [{ rel: "http://opds-spec.org/acquisition", href: at("book", String(b.id), "file"), type: b.format === "pdf" ? PDF_MIME : EPUB_MIME, title: "Download" }];
    if (b.has_cover) {
      links.push({ rel: "http://opds-spec.org/image", href: at("book", String(b.id), "cover"), type: "image/jpeg", title: "Cover" });
      links.push({ rel: "http://opds-spec.org/image/thumbnail", href: at("book", String(b.id), "cover"), type: "image/jpeg", title: "Cover" });
    }
    const series = b.series ? `${b.series}${b.series_index != null ? ` #${b.series_index}` : ""}. ` : "";
    return { id: `lunarpage:book:${b.id}`, title: b.title, updated: new Date(full.updated_at + "Z").toISOString(), authors: b.author ? [b.author] : [], summary: (series + (full.description || "")).slice(0, 1500), links };
  };
  const books = (id: string, title: string, f: BookFilter, sort: Sort, self: string) => {
    const list = listBooks(user!, f, sort, PAGE + 1, pageNo * PAGE);
    const more = list.length > PAGE;
    const sep = self.includes("?") ? "&" : "?";
    return xml(feedToXml({
      id: `lunarpage:${id}`, title, updated: nowIso(), selfHref: self, startHref: base, upHref: base, kind: "acquisition",
      searchHref: at("opensearch.xml"), nextHref: more ? `${self}${sep}page=${pageNo + 1}` : undefined,
      entries: list.slice(0, PAGE).map(bookEntry),
    }));
  };

  const [head, arg, tail] = segs;
  switch (head ?? "") {
    case "":
      return xml(feedToXml({
        id: "lunarpage:root", title: "LunarPage", updated: nowIso(), selfHref: base, startHref: base, searchHref: at("opensearch.xml"),
        entries: [
          navAcq("reading", "Continue reading", at("reading"), "Books you've started"),
          navAcq("new", "Recently added", at("new")),
          navAcq("want", "Want to read", at("want")),
          navAcq("all", "All books", at("all"), "By title"),
          nav("authors", "Authors", at("authors")),
          nav("series", "Series", at("series")),
          nav("shelves", "Collections and reading lists", at("shelves")),
        ],
      }));
    case "new": return books("new", "Recently added", {}, "added", at("new"));
    case "reading": return books("reading", "Continue reading", { status: "reading" }, "recent", at("reading"));
    case "want": return books("want", "Want to read", { want: true }, "added", at("want"));
    case "all": return books("all", "All books", {}, "title", at("all"));
    case "authors":
      return xml(feedToXml({ id: "lunarpage:authors", title: "Authors", updated: nowIso(), selfHref: at("authors"), startHref: base, upHref: base,
        entries: listAuthors(user).map((a) => navAcq(`author:${a.key}`, a.name, at("author", a.name), `${a.books} book${a.books === 1 ? "" : "s"}`)) }));
    case "author": return books(`author:${arg}`, arg ?? "", { author: arg }, "published", at("author", arg ?? ""));
    case "series":
      if (arg) return books(`series:${arg}`, arg, { series: arg }, "series", at("series", arg));
      return xml(feedToXml({ id: "lunarpage:series", title: "Series", updated: nowIso(), selfHref: at("series"), startHref: base, upHref: base,
        entries: listSeries(user).map((s) => navAcq(`series:${s.name}`, s.name, at("series", s.name), `${s.books} books · ${s.author}`)) }));
    case "shelves": {
      const shelves = db.prepare("SELECT id, name, kind FROM shelves WHERE user_id = ? ORDER BY kind, name").all(user.id) as { id: number; name: string; kind: string }[];
      return xml(feedToXml({ id: "lunarpage:shelves", title: "Collections and reading lists", updated: nowIso(), selfHref: at("shelves"), startHref: base, upHref: base,
        entries: shelves.map((s) => navAcq(`shelf:${s.id}`, s.name, at("shelf", String(s.id)), s.kind === "list" ? "Reading list" : "Collection")) }));
    }
    case "shelf": {
      const s = db.prepare("SELECT id, name FROM shelves WHERE id = ? AND user_id = ?").get(Number(arg), user.id) as { id: number; name: string } | undefined;
      if (!s) return new Response("Not found", { status: 404 });
      return books(`shelf:${s.id}`, s.name, { shelfId: s.id }, "title", at("shelf", String(s.id)));
    }
    case "search": {
      const q = (url.searchParams.get("q") ?? "").trim().slice(0, 200);
      return books(`search:${q}`, `Search: ${q}`, { q }, "title", `${at("search")}?q=${encodeURIComponent(q)}`);
    }
    case "opensearch.xml":
      return xml(`<?xml version="1.0" encoding="UTF-8"?>
<OpenSearchDescription xmlns="http://a9.com/-/spec/opensearch/1.1/">
  <ShortName>LunarPage</ShortName><Description>Search the library</Description><InputEncoding>UTF-8</InputEncoding>
  <Url type="${OPDS_ACQUISITION_TYPE}" template="${escapeXml(at("search"))}?q={searchTerms}"/>
</OpenSearchDescription>`, "application/opensearchdescription+xml;charset=utf-8");
    case "book": {
      const b = bookFor(user, Number(arg));
      if (!b) return new Response("Not found", { status: 404 });
      if (tail === "file") return sendFile(b.file_path, req, { download: path.basename(b.file_path) });
      if (tail === "cover" && b.cover) return sendFile(path.join(COVERS_DIR, path.basename(b.cover)), req, { cache: "private, max-age=86400" });
      return new Response("Not found", { status: 404 });
    }
  }
  return new Response("Not found", { status: 404 });
}
