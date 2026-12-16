"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import BookCard, { Cover, type Book } from "@/app/components/BookCard";
import Icon from "@/app/components/Icon";

interface Shelf { id: number; kind: "collection" | "list"; name: string; description: string; books: Book[] }

const send = (url: string, method: string, body?: unknown) =>
  fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });

export default function ShelfPage() {
  const { id } = useParams<{ id: string }>()!;
  const router = useRouter();
  const [s, setS] = useState<Shelf | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [desc, setDesc] = useState("");
  const load = useCallback(() => fetch(`/api/shelves/${id}`).then(r => (r.ok ? r.json() : null)).then(d => { setS(d); if (d) { setName(d.name); setDesc(d.description); } }), [id]);
  useEffect(() => { load(); }, [load]);

  if (s === null) return <div className="loading">Loading…</div>;
  const list = s.kind === "list";

  const move = async (i: number, d: -1 | 1) => {
    const order = s.books.map(b => b.id);
    const j = i + d;
    if (j < 0 || j >= order.length) return;
    [order[i], order[j]] = [order[j], order[i]];
    setS({ ...s, books: order.map(x => s.books.find(b => b.id === x)!) });
    await send(`/api/shelves/${s.id}`, "POST", { order });
  };
  const remove = async (bookId: number) => { await send(`/api/shelves/${s.id}`, "POST", { remove: bookId }); load(); };

  return (
    <div className="page page-wide">
      <Link href="/shelves" className="back-link">← Shelves</Link>
      <div className="dash-header">
        <div>
          <h1 className="dash-title">{s.name}</h1>
          <p className="dash-subtitle">{list ? "Reading list" : "Collection"} · {s.books.length} book{s.books.length === 1 ? "" : "s"}</p>
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <button className="btn btn-ghost btn-sm" onClick={() => setEditing(v => !v)}><Icon name="edit" size={14} /> {editing ? "Done" : "Edit"}</button>
        </div>
      </div>
      {s.description && !editing && <p className="book-desc" style={{ marginBottom: 18 }}>{s.description}</p>}
      {editing && (
        <div className="card form-stack" style={{ marginBottom: 20 }}>
          <input className="form-input" value={name} onChange={e => setName(e.target.value)} />
          <textarea className="form-textarea" rows={3} value={desc} onChange={e => setDesc(e.target.value)} placeholder="Description (optional)" />
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-primary btn-sm" onClick={async () => { await send(`/api/shelves/${s.id}`, "PUT", { name, description: desc }); setEditing(false); load(); }}>Save</button>
            <button className="btn btn-danger btn-sm" onClick={async () => { if (confirm(`Delete "${s.name}"? The books stay in the library.`)) { await send(`/api/shelves/${s.id}`, "DELETE"); router.replace("/shelves"); } }}><Icon name="trash" size={14} /> Delete</button>
          </div>
        </div>
      )}
      {!s.books.length && <div className="empty-state"><p className="empty-title">Empty</p><p className="empty-desc">Add books from a book&apos;s page with the Shelves button.</p></div>}
      {list || editing ? (
        <div className="row-list">
          {s.books.map((b, i) => (
            <div key={b.id} className="row-card" style={{ display: "flex", alignItems: "center", gap: 12, padding: 10 }}>
              {list && <b style={{ width: 24, textAlign: "right", color: "var(--text-muted)" }}>{i + 1}</b>}
              <Link href={`/book/${b.id}`} style={{ width: 46, flexShrink: 0 }}><Cover book={b} /></Link>
              <Link href={`/book/${b.id}`} style={{ flex: 1, minWidth: 0 }}>
                <div className="book-card-title">{b.title}</div>
                <div className="book-card-sub">{b.author}{b.completed ? " · ✓ read" : b.percent ? ` · ${Math.round(b.percent)}%` : ""}</div>
              </Link>
              {editing && <>
                {list && <button className="btn btn-ghost btn-icon" onClick={() => move(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>}
                {list && <button className="btn btn-ghost btn-icon" onClick={() => move(i, 1)} disabled={i === s.books.length - 1} aria-label="Move down">↓</button>}
                <button className="btn btn-ghost btn-icon" onClick={() => remove(b.id)} aria-label="Take off"><Icon name="close" size={14} /></button>
              </>}
            </div>
          ))}
        </div>
      ) : <div className="book-grid">{s.books.map(b => <BookCard key={b.id} book={b} />)}</div>}
    </div>
  );
}
