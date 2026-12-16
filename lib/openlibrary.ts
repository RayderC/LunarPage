// Open Library (free, no key): look a book up to fill in its description, year, publisher, subjects and cover.
import { safeFetch } from "./safeUrl";
import { plainDescription } from "./epub";

const UA = "LunarPage/0.1 (self-hosted book library)";

export interface OlHit {
  key: string; title: string; author: string; year: number | null; coverId: number | null;
  isbn: string; publisher: string; subjects: string[]; pages: number | null; editions: number;
}

async function getJson<T>(url: string): Promise<T> {
  const { buffer } = await safeFetch(url, { maxBytes: 4 * 1024 * 1024, timeoutMs: 15_000, headers: { "User-Agent": UA, Accept: "application/json" } });
  return JSON.parse(buffer.toString("utf8")) as T;
}

/** Strips a subtitle and series noise so "As Good As Dead: The brand new …" still finds the book. */
export function searchTitle(t: string): string {
  return t.replace(/\s*[:(\[].*$/, "").replace(/\s+-\s+.*$/, "").trim() || t;
}

export async function searchOpenLibrary(title: string, author = ""): Promise<OlHit[]> {
  const p = new URLSearchParams({
    title: searchTitle(title), limit: "8",
    fields: "key,title,author_name,first_publish_year,cover_i,isbn,publisher,subject,number_of_pages_median,edition_count",
  });
  if (author) p.set("author", author);
  type Doc = { key: string; title: string; author_name?: string[]; first_publish_year?: number; cover_i?: number; isbn?: string[]; publisher?: string[]; subject?: string[]; number_of_pages_median?: number; edition_count?: number };
  let j = await getJson<{ docs: Doc[] }>(`https://openlibrary.org/search.json?${p}`);
  // Author spellings differ ("RF Kuang"): try the title alone before giving up.
  if (!j.docs.length && author) { p.delete("author"); j = await getJson<{ docs: Doc[] }>(`https://openlibrary.org/search.json?${p}`); }
  return j.docs.map((d) => ({
    key: d.key, title: d.title, author: d.author_name?.[0] ?? "", year: d.first_publish_year ?? null, coverId: d.cover_i ?? null,
    isbn: d.isbn?.find((i) => i.length === 13) ?? d.isbn?.[0] ?? "", publisher: d.publisher?.[0] ?? "",
    subjects: (d.subject ?? []).filter((s) => s.length <= 30 && !/[=:]/.test(s)).slice(0, 8), pages: d.number_of_pages_median ?? null,
    editions: d.edition_count ?? 0,
  }));
}

/** A work's description (search results don't carry it). */
export async function workDescription(key: string): Promise<string> {
  if (!/^\/works\/OL\d+W$/.test(key)) return "";
  const w = await getJson<{ description?: string | { value: string } }>(`https://openlibrary.org${key}.json`);
  const d = typeof w.description === "string" ? w.description : w.description?.value ?? "";
  // Open Library descriptions often end in a "----------" block of links.
  return plainDescription(d.split(/\n-{3,}/)[0].replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")).trim();
}

export const coverUrl = (id: number, size: "S" | "M" | "L" = "L") => `https://covers.openlibrary.org/b/id/${id}-${size}.jpg`;

export async function fetchCover(id: number): Promise<Buffer> {
  const { buffer, contentType } = await safeFetch(coverUrl(id), { maxBytes: 10 * 1024 * 1024, timeoutMs: 20_000, headers: { "User-Agent": UA } });
  if (!contentType.startsWith("image/") || buffer.length < 1000) throw new Error("Open Library has no picture for that cover");
  return buffer;
}
