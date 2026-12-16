"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { BookShelf, Cover, seriesLabel, type Book } from "@/app/components/BookCard";
import Icon from "@/app/components/Icon";
import Modal from "@/app/components/Modal";
import { useMe } from "@/app/components/MeContext";
import BookEditor from "./BookEditor";
import NewShelf from "@/app/components/NewShelf";
import { fmtSize, fmtTime } from "@/app/components/format";

export interface BookDetail extends Book {
  description: string; publisher: string; published: string; language: string; isbn: string; file_name: string; file_size: number;
  parts: number; words: number; tags: string[]; edited: number; source: string; added_at: string;
  progress: { percent: number; completed: number; started_at: string; finished_at: string | null; updated_at: string } | null;
  rating: { stars: number; review: string } | null; want: number;
  shelves: { id: number; name: string; kind: string; has: number }[]; seconds: number; marks: number;
  reviews: { username: string; stars: number; review: string; updated_at: string }[];
  inSeries: Book[]; byAuthor: Book[];
}

const send = (url: string, method: string, body?: unknown) =>
  fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });

/** About 250 words a minute. */
const readingTime = (words: number) => words ? fmtTime(words / 250 * 60) : "";

export default function BookPage() {
  const { id } = useParams<{ id: string }>()!;
  const me = useMe();
  const router = useRouter();
  const [b, setB] = useState<BookDetail | null>(null);
  const [error, setError] = useState("");
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [newShelf, setNewShelf] = useState<"collection" | "list" | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const load = useCallback(() => {
    fetch(`/api/books/${id}`).then(async r => {
      if (!r.ok) { setError((await r.json().catch(() => ({}))).message || "Couldn't load this book"); return; }
      setB(await r.json());
    }).catch(() => setError("Couldn't load this book"));
  }, [id]);
  useEffect(load, [load]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  if (error) return <div className="page"><Link href="/library" className="back-link">← Library</Link><div className="empty-state"><p className="empty-title">{error}</p></div></div>;
  if (!b) return <div className="loading">Loading…</div>;

  const pct = b.progress?.percent ?? 0;
  const done = !!b.progress?.completed;
  const stars = b.rating?.stars ?? 0;

  const act = async (p: Promise<Response>) => { const r = await p; if (!r.ok) alert((await r.json().catch(() => ({}))).message || "That didn't work"); load(); };
  const rate = (n: number) => act(send(`/api/books/${b.id}/rating`, "PUT", { stars: n === stars ? 0 : n, review: b.rating?.review ?? "" }));
  const toggleShelf = (s: { id: number; has: number }) => act(send(`/api/shelves/${s.id}`, "POST", s.has ? { remove: b.id } : { add: b.id }));

  return (
    <div className="page page-wide">
      <button className="back-link" onClick={() => (history.length > 1 ? router.back() : router.push("/library"))} style={{ background: "none", border: 0, cursor: "pointer" }}>← Back</button>
      <div className="book-hero">
        <Cover book={b} />
        <div>
          <h1>{b.title}</h1>
          <div className="by">
            {b.author && <>by <Link href={`/library?author=${encodeURIComponent(b.author)}&sort=published`}>{b.author}</Link></>}
            {b.series && <> · <Link href={`/library?series=${encodeURIComponent(b.series)}`}>{seriesLabel(b)}</Link></>}
          </div>
          <div className="book-meta">
            <span>{b.format.toUpperCase()}</span>
            {b.format === "pdf" ? b.parts > 0 && <span>{b.parts} pages</span> : b.words > 0 && <span>~{readingTime(b.words)} to read</span>}
            {b.published && <span>{b.published.slice(0, 4)}</span>}
            {b.publisher && <span>{b.publisher}</span>}
            <span>{fmtSize(b.file_size)}</span>
          </div>
          {b.progress && (
            <div className="book-progress">
              {done ? <span className="badge badge-green">Finished{b.progress.finished_at ? ` ${b.progress.finished_at.slice(0, 10)}` : ""}</span> : <>
                <div className="bar"><i style={{ width: `${pct}%` }} /></div><span>{Math.round(pct)}%</span>
              </>}
              {b.seconds > 0 && <span>· {fmtTime(b.seconds)} read</span>}
            </div>
          )}
          <div className="book-actions">
            <Link href={`/read/${b.id}`} className="btn btn-primary"><Icon name="book" size={16} /> {done ? "Read again" : pct > 0 ? "Continue" : "Read"}</Link>
            <button className={`btn ${b.want ? "btn-secondary" : "btn-ghost"}`} onClick={() => act(send(`/api/books/${b.id}/want`, b.want ? "DELETE" : "PUT"))}>
              <Icon name="star" size={16} /> {b.want ? "On want to read" : "Want to read"}
            </button>
            <div style={{ position: "relative" }} ref={menuRef}>
              <button className="btn btn-ghost" onClick={() => setMenu(v => !v)}><Icon name="layers" size={16} /> Shelves</button>
              {menu && (
                <div className="menu-pop">
                  {b.shelves.map(s => (
                    <button key={s.id} onClick={() => toggleShelf(s)}>
                      <span style={{ width: 16 }}>{s.has ? "✓" : ""}</span>{s.name}<small style={{ marginLeft: "auto", color: "var(--text-muted)" }}>{s.kind === "list" ? "list" : ""}</small>
                    </button>
                  ))}
                  {b.shelves.length > 0 && <hr />}
                  <button onClick={() => { setMenu(false); setNewShelf("collection"); }}><Icon name="plus" size={14} /> New collection…</button>
                  <button onClick={() => { setMenu(false); setNewShelf("list"); }}><Icon name="plus" size={14} /> New reading list…</button>
                </div>
              )}
            </div>
            <a className="btn btn-ghost" href={`/api/read/${b.id}/file?download=1`}><Icon name="download" size={16} /> Download</a>
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
            <span className="stars" aria-label="Your rating">
              {[1, 2, 3, 4, 5].map(n => <button key={n} className={n <= stars ? "on" : ""} onClick={() => rate(n)} aria-label={`${n} star${n > 1 ? "s" : ""}`}>★</button>)}
            </span>
            <button className="btn btn-ghost btn-sm" onClick={() => setReview(b.rating?.review ?? "")}>{b.rating?.review ? "Edit review" : "Write a review"}</button>
            {b.progress && (done
              ? <button className="btn btn-ghost btn-sm" onClick={() => act(send(`/api/books/${b.id}/progress`, "POST", { completed: false }))}>Mark not finished</button>
              : <button className="btn btn-ghost btn-sm" onClick={() => act(send(`/api/books/${b.id}/progress`, "POST", { completed: true }))}>Mark finished</button>)}
            {!b.progress && <button className="btn btn-ghost btn-sm" onClick={() => act(send(`/api/books/${b.id}/progress`, "POST", { completed: true }))}>I&apos;ve read this</button>}
            {b.progress && <button className="btn btn-ghost btn-sm" onClick={() => { if (confirm("Forget your place in this book?")) act(send(`/api/books/${b.id}/progress`, "DELETE")); }}>Reset progress</button>}
            {me.isAdmin && <button className="btn btn-ghost btn-sm" onClick={() => setEditing(true)}><Icon name="edit" size={14} /> Edit</button>}
          </div>
          {b.rating?.review && <p className="review" style={{ borderTop: 0, paddingTop: 8 }}><i>“{b.rating.review}”</i></p>}
        </div>
      </div>

      {b.description && <section className="card" style={{ marginBottom: 24 }}><p className="book-desc">{b.description}</p></section>}
      {b.tags.length > 0 && <div className="chip-row" style={{ marginBottom: 24 }}>{b.tags.map(t => <Link key={t} href={`/library?tag=${encodeURIComponent(t)}`} className="filter-chip">#{t}</Link>)}</div>}

      {b.reviews.length > 0 && (
        <section style={{ marginBottom: 28 }}>
          <h2 className="shelf-section-title" style={{ marginBottom: 6 }}>What others thought</h2>
          {b.reviews.map(r => (
            <div key={r.username} className="review"><b>{r.username}</b>{r.stars > 0 && <span className="stars small">{"★".repeat(r.stars)}</span>}{r.review && <p style={{ marginTop: 4 }}>{r.review}</p>}</div>
          ))}
        </section>
      )}

      <BookShelf title={`${b.series} series`} books={b.inSeries} sub={x => x.series_index != null ? `Book ${+x.series_index.toFixed(2)}` : x.author} />
      <BookShelf title={`More by ${b.author}`} books={b.byAuthor} />
      <p className="settings-hint" style={{ marginTop: 10 }}>{b.file_name}</p>

      {editing && <BookEditor book={b} onClose={() => setEditing(false)} onSaved={load} onDeleted={() => router.replace("/library")} />}
      {newShelf && <NewShelf kind={newShelf} bookId={b.id} onClose={() => setNewShelf(null)} onDone={load} />}
      {review !== null && (
        <Modal title="Your review" onClose={() => setReview(null)} footer={<>
          <button className="btn btn-ghost" onClick={() => setReview(null)}>Cancel</button>
          <button className="btn btn-primary" onClick={async () => { await act(send(`/api/books/${b.id}/rating`, "PUT", { stars, review })); setReview(null); }}>Save</button>
        </>}>
          <textarea className="form-textarea" rows={8} value={review} onChange={e => setReview(e.target.value)} placeholder="What did you think?" autoFocus />
          <p className="form-hint">Others who can see this book can read your review.</p>
        </Modal>
      )}
    </div>
  );
}
