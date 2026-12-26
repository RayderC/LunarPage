"use client";

import Link from "next/link";
import { useState } from "react";

export interface Book {
  id: number; title: string; author: string; series: string; series_index: number | null; format: string;
  cover_at: number; has_cover: number; percent: number | null; completed: number; want: number; stars: number | null;
  added_at?: string; updated_at?: string | null; words?: number; parts?: number; published?: string;
}

/** A cover, or the title on a plain card when the book has none (or it fails to load). */
export function Cover({ book, className = "" }: { book: Pick<Book, "id" | "title" | "author" | "cover_at" | "has_cover">; className?: string }) {
  const [broken, setBroken] = useState(false);
  return (
    <div className={`cover ${className}`}>
      {book.has_cover && !broken
        ? <img src={`/api/cover/${book.id}?v=${book.cover_at}&small=1`} alt="" loading="lazy" onError={() => setBroken(true)} />
        : <div className="cover-blank"><b>{book.title}</b>{book.author && <span>{book.author}</span>}</div>}
    </div>
  );
}

export const seriesLabel = (b: Pick<Book, "series" | "series_index">) =>
  b.series ? `${b.series}${b.series_index != null ? ` #${+b.series_index.toFixed(2)}` : ""}` : "";

/** A book in a grid or shelf: cover with progress, title, author. */
export default function BookCard({ book, sub }: { book: Book; sub?: string }) {
  const pct = book.percent ?? 0;
  return (
    <Link href={`/book/${book.id}`} className="book-card" title={book.title}>
      <div style={{ position: "relative" }}>
        <Cover book={book} />
        {book.completed ? <span className="cover-badge done">✓ READ</span> : book.format === "pdf" ? <span className="cover-badge">PDF</span> : null}
        {book.want && !book.completed && pct === 0 ? <span className="cover-badge want">★ WANT</span> : null}
        {!book.completed && pct > 0 && <div className="cover-bar"><i style={{ width: `${Math.max(3, pct)}%` }} /></div>}
      </div>
      <div>
        <div className="book-card-title">{book.title}</div>
        <div className="book-card-sub">{sub ?? (book.author || seriesLabel(book) || "\u00a0")}</div>
      </div>
    </Link>
  );
}

/** A row of books with a heading, scrolling sideways. */
export function BookShelf({ title, books, more, sub }: { title: string; books: Book[]; more?: { href: string; label?: string }; sub?: (b: Book) => string }) {
  if (!books.length) return null;
  return (
    <section className="book-shelf">
      <div className="book-shelf-head">
        <h2>{title}</h2>
        {more && <Link href={more.href} className="shelf-view-all">{more.label ?? "See all →"}</Link>}
      </div>
      <div className="book-track">
        {books.map(b => <BookCard key={b.id} book={b} sub={sub?.(b)} />)}
      </div>
    </section>
  );
}
