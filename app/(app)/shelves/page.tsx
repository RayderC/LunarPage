"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Cover } from "@/app/components/BookCard";
import Icon from "@/app/components/Icon";
import NewShelf from "@/app/components/NewShelf";

interface Shelf { id: number; kind: "collection" | "list"; name: string; description: string; count: number; covers: number[] }

/** Collections and reading lists. */
export default function ShelvesPage() {
  const [shelves, setShelves] = useState<Shelf[] | null>(null);
  const [making, setMaking] = useState<"collection" | "list" | null>(null);
  const load = () => fetch("/api/shelves").then(r => r.json()).then(setShelves).catch(() => setShelves([]));
  useEffect(() => { load(); }, []);

  const section = (kind: "collection" | "list", title: string, hint: string) => {
    const list = (shelves ?? []).filter(s => s.kind === kind);
    return (
      <section style={{ marginBottom: 32 }}>
        <div className="book-shelf-head">
          <h2 className="shelf-section-title">{title}</h2>
          <button className="btn btn-ghost btn-sm" onClick={() => setMaking(kind)}><Icon name="plus" size={14} /> New</button>
        </div>
        {list.length ? (
          <div className="shelf-tiles">
            {list.map(s => (
              <Link key={s.id} href={`/shelves/${s.id}`} className="shelf-tile">
                <div className="shelf-tile-covers">
                  {Array.from({ length: 4 }, (_, i) => s.covers[i]
                    ? <Cover key={i} book={{ id: s.covers[i], title: "", author: "", cover_at: 0, has_cover: 1 }} />
                    : <div key={i} className="cover" style={{ height: 92, aspectRatio: "auto", opacity: .35 }} />)}
                </div>
                <div><b>{s.name}</b><br /><span>{s.count} book{s.count === 1 ? "" : "s"}</span></div>
              </Link>
            ))}
          </div>
        ) : <p className="settings-hint">{hint}</p>}
      </section>
    );
  };

  return (
    <div className="page page-wide">
      <div className="dash-header"><div><h1 className="dash-title">Shelves</h1><p className="dash-subtitle">Your own groups of books. Only you see them.</p></div></div>
      <div className="shelf-tiles" style={{ marginBottom: 28 }}>
        <Link href="/library?want=1" className="shelf-tile"><b>★ Want to read</b><span>Books you&apos;ve marked to read next</span></Link>
        <Link href="/library?status=reading&sort=recent" className="shelf-tile"><b>Reading now</b><span>Started, not finished</span></Link>
        <Link href="/library?status=finished&sort=recent" className="shelf-tile"><b>✓ Finished</b><span>Everything you&apos;ve read</span></Link>
      </div>
      {!shelves ? <div className="loading">Loading…</div> : <>
        {section("collection", "Collections", "None yet. A collection groups books in any order, like \"Comfort reads\". Make one here or from a book's Shelves button.")}
        {section("list", "Reading lists", "None yet. A reading list keeps books in an order you choose, like a series in reading order.")}
      </>}
      {making && <NewShelf kind={making} onClose={() => setMaking(null)} onDone={() => load()} />}
    </div>
  );
}
