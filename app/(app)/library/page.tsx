"use client";

import Link from "next/link";
import { Suspense, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import BookCard, { Cover, type Book } from "@/app/components/BookCard";

interface Author { name: string; key: string; books: number; cover_id: number }
interface Series { name: string; books: number; author: string; cover_id: number }
interface Tag { tag: string; books: number }

export default function LibraryPage() {
  return <Suspense fallback={<div className="loading">Loading…</div>}><Library /></Suspense>;
}

const SORTS: [string, string][] = [["title", "Title"], ["author", "Author"], ["added", "Recently added"], ["recent", "Recently read"], ["series", "Series"], ["published", "Published"]];
const STATUS: [string, string][] = [["", "All"], ["unread", "Not started"], ["reading", "Reading"], ["finished", "Finished"]];

function Library() {
  const params = useSearchParams()!;
  const router = useRouter();
  const pathname = usePathname();
  const view = params.get("view") || "books";
  const author = params.get("author") || "";
  const series = params.get("series") || "";
  const tag = params.get("tag") || "";
  const status = params.get("status") || "";
  const want = params.get("want") === "1";
  const sort = params.get("sort") || (series ? "series" : "title");
  const format = params.get("format") || "";
  const [q, setQ] = useState(params.get("q") || "");
  const [books, setBooks] = useState<Book[] | null>(null);
  const [groups, setGroups] = useState<(Author | Series | Tag)[] | null>(null);
  const [tags, setTags] = useState<Tag[]>([]);

  const set = (changes: Record<string, string>) => {
    const p = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(changes)) if (v) p.set(k, v); else p.delete(k);
    router.replace(`${pathname}?${p.toString()}`, { scroll: false });
  };

  useEffect(() => {
    if (view !== "books") {
      setGroups(null);
      fetch(`/api/books?view=${view}`).then(r => r.json()).then(setGroups).catch(() => setGroups([]));
      return;
    }
    const p = new URLSearchParams({ sort });
    if (author) p.set("author", author);
    if (series) p.set("series", series);
    if (tag) p.set("tag", tag);
    if (status) p.set("status", status);
    if (want) p.set("want", "1");
    if (format) p.set("format", format);
    setBooks(null);
    fetch(`/api/books?${p}`).then(r => r.json()).then(setBooks).catch(() => setBooks([]));
  }, [view, author, series, tag, status, want, sort, format]);

  useEffect(() => { fetch("/api/books?view=tags").then(r => r.json()).then(setTags).catch(() => {}); }, []);

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    if (!books || !t) return books;
    return books.filter(b => `${b.title} ${b.author} ${b.series}`.toLowerCase().includes(t));
  }, [books, q]);

  const heading = author || series || (tag && `#${tag}`) || (want ? "Want to read" : "Library");
  const scoped = author || series || tag || want;

  return (
    <div className="page page-wide">
      <div className="dash-header">
        <div>
          {scoped && <Link href="/library" className="back-link">← Library</Link>}
          <h1 className="dash-title">{heading}</h1>
          <p className="dash-subtitle">
            {view === "books" ? (shown ? `${shown.length} book${shown.length === 1 ? "" : "s"}` : "Loading…") : groups ? `${groups.length} ${view}` : "Loading…"}
          </p>
        </div>
      </div>

      {!scoped && (
        <div className="tabs" style={{ marginBottom: 16 }}>
          {[["books", "Books"], ["authors", "Authors"], ["series", "Series"], ["tags", "Tags"]].map(([v, l]) => (
            <button key={v} className={`tab ${view === v ? "active" : ""}`} onClick={() => set({ view: v === "books" ? "" : v })}>{l}</button>
          ))}
        </div>
      )}

      {view === "books" && (
        <>
          <div className="library-search-row" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 12 }}>
            <input className="form-input" type="search" placeholder="Search title, author, series…" value={q} onChange={e => setQ(e.target.value)} style={{ flex: "1 1 220px", minWidth: 0 }} />
            <select className="form-select" value={sort} onChange={e => set({ sort: e.target.value })} aria-label="Sort" style={{ width: "auto" }}>
              {SORTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
          <div className="chip-row" style={{ marginBottom: 18 }}>
            {STATUS.map(([v, l]) => (
              <button key={v} className={`filter-chip ${status === v ? "filter-chip--active" : ""}`} onClick={() => set({ status: v })}>{l}</button>
            ))}
            <button className={`filter-chip ${want ? "filter-chip--active" : ""}`} onClick={() => set({ want: want ? "" : "1" })}>Want to read</button>
            <button className={`filter-chip ${format === "pdf" ? "filter-chip--active" : ""}`} onClick={() => set({ format: format === "pdf" ? "" : "pdf" })}>PDF only</button>
            {tag && <button className="filter-chip filter-chip--active" onClick={() => set({ tag: "" })}>#{tag} ✕</button>}
            {!tag && tags.slice(0, 8).map(t => <button key={t.tag} className="filter-chip" onClick={() => set({ tag: t.tag })}>#{t.tag} <span className="filter-chip-count">{t.books}</span></button>)}
          </div>
          {!shown ? <div className="loading">Loading…</div>
            : !shown.length ? <div className="empty-state"><p className="empty-title">Nothing here</p><p className="empty-desc">No books match.</p></div>
            : <div className="book-grid">{shown.map(b => <BookCard key={b.id} book={b} sub={series ? (b.series_index != null ? `Book ${+b.series_index.toFixed(2)}` : b.author) : undefined} />)}</div>}
        </>
      )}

      {view === "authors" && groups && (
        <div className="author-grid">
          {(groups as Author[]).map(a => (
            <Link key={a.key} href={`/library?author=${encodeURIComponent(a.name)}&sort=published`} className="author-card">
              <Cover book={{ id: a.cover_id, title: a.name, author: "", cover_at: 0, has_cover: 1 }} />
              <div><b>{a.name}</b><span>{a.books} book{a.books === 1 ? "" : "s"}</span></div>
            </Link>
          ))}
        </div>
      )}
      {view === "series" && groups && (
        groups.length ? (
          <div className="author-grid">
            {(groups as Series[]).map(s => (
              <Link key={s.name} href={`/library?series=${encodeURIComponent(s.name)}`} className="author-card">
                <Cover book={{ id: s.cover_id, title: s.name, author: "", cover_at: 0, has_cover: 1 }} />
                <div><b>{s.name}</b><span>{s.books} book{s.books === 1 ? "" : "s"} · {s.author}</span></div>
              </Link>
            ))}
          </div>
        ) : <div className="empty-state"><p className="empty-title">No series yet</p><p className="empty-desc">Books that say they belong to a series show up here. Admins can set a book&apos;s series on its page.</p></div>
      )}
      {view === "tags" && groups && (
        <div className="chip-row">
          {(groups as Tag[]).map(t => <Link key={t.tag} href={`/library?tag=${encodeURIComponent(t.tag)}`} className="filter-chip">#{t.tag} <span className="filter-chip-count">{t.books}</span></Link>)}
          {!groups.length && <p className="empty-desc">No tags yet.</p>}
        </div>
      )}
    </div>
  );
}
