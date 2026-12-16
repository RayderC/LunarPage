"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { BookShelf, type Book } from "@/app/components/BookCard";
import { useMe } from "@/app/components/MeContext";

const get = (q: string): Promise<Book[]> => fetch(`/api/books?${q}`).then(r => (r.ok ? r.json() : [])).catch(() => []);

/** Home: what you're reading, what you want to read, what's new, and what you finished. */
export default function Home() {
  const me = useMe();
  const [data, setData] = useState<{ reading: Book[]; want: Book[]; added: Book[]; finished: Book[]; unread: Book[] } | null>(null);
  useEffect(() => {
    Promise.all([
      get("status=reading&sort=recent&limit=20"), get("want=1&sort=added&limit=30"), get("sort=added&limit=20"),
      get("status=finished&sort=recent&limit=20"), get("status=unread&limit=5000"),
    ]).then(([reading, want, added, finished, unread]) => {
      // A few books you haven't opened, different each visit.
      const pick = [...unread].sort(() => Math.random() - 0.5).slice(0, 14);
      setData({ reading, want, added, finished, unread: pick });
    });
  }, []);

  if (!data) return <div className="loading">Loading…</div>;
  const empty = !data.added.length;
  const hour = new Date().getHours();
  return (
    <div className="page page-wide">
      <div className="dash-header">
        <div>
          <h1 className="dash-title">{hour < 5 || hour >= 21 ? "Good night" : hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening"}, {me.username}</h1>
          <p className="dash-subtitle">{data.reading.length ? `${data.reading.length} book${data.reading.length === 1 ? "" : "s"} on the go` : "Pick something to read"}</p>
        </div>
      </div>
      {empty && (
        <div className="empty-state">
          <p className="empty-title">No books yet</p>
          <p className="empty-desc">{me.isAdmin ? <>Put EPUBs or PDFs in the library folder, or <Link className="text-link" href="/add">add some</Link>.</> : "An admin hasn't added any books you can see yet."}</p>
        </div>
      )}
      <BookShelf title="Continue reading" books={data.reading} sub={b => `${Math.round(b.percent ?? 0)}% · ${b.author}`} />
      <BookShelf title="Want to read" books={data.want} more={{ href: "/library?want=1" }} />
      <BookShelf title="Recently added" books={data.added} more={{ href: "/library?sort=added" }} />
      <BookShelf title="Not started yet" books={data.unread} more={{ href: "/library?status=unread" }} />
      <BookShelf title="Finished" books={data.finished} more={{ href: "/library?status=finished" }} />
    </div>
  );
}
