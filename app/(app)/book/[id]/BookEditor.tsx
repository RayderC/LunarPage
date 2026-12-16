"use client";

import { useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import Modal from "@/app/components/Modal";
import type { BookDetail } from "./page";

interface OlHit { key: string; title: string; author: string; year: number | null; cover: string | null; publisher: string; isbn: string; subjects: string[]; editions: number }

const FIELDS: [string, string][] = [["description", "Description"], ["cover", "Cover"], ["published", "Year"], ["publisher", "Publisher"], ["isbn", "ISBN"], ["tags", "Subjects as tags"], ["title", "Title"], ["author", "Author"]];

/** Admins: edit a book's details and cover, fill them in from Open Library, or delete it. */
export default function BookEditor({ book, onClose, onSaved, onDeleted }: { book: BookDetail; onClose: () => void; onSaved: () => void; onDeleted: () => void }) {
  const [tab, setTab] = useState<"details" | "lookup" | "danger">("details");
  const [f, setF] = useState({
    title: book.title, author: book.author, series: book.series, series_index: book.series_index == null ? "" : String(book.series_index),
    description: book.description, publisher: book.publisher, published: book.published, language: book.language, isbn: book.isbn,
    tags: book.tags.join(", "),
  });
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [hits, setHits] = useState<OlHit[] | null>(null);
  const [q, setQ] = useState({ title: book.title, author: book.author });
  const [pick, setPick] = useState(new Set(["description", "cover", "published", "publisher", "isbn"]));
  const fileRef = useRef<HTMLInputElement>(null);

  const field = (k: keyof typeof f, label: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <div className="form-group">
      <label className="form-label">{label}</label>
      <input className="form-input" value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} {...props} />
    </div>
  );

  async function save() {
    setBusy(true); setMsg("");
    const r = await fetch(`/api/books/${book.id}`, {
      method: "PUT", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...f, tags: f.tags.split(",").map(t => t.trim()).filter(Boolean), series_index: f.series_index.trim() === "" ? null : f.series_index }),
    });
    setBusy(false);
    if (!r.ok) { setMsg((await r.json().catch(() => ({}))).message || "Couldn't save"); return; }
    onSaved(); onClose();
  }

  async function uploadCover(file: File) {
    setBusy(true); setMsg("");
    const r = await fetch(`/api/books/${book.id}/cover`, { method: "POST", headers: { "Content-Type": file.type }, body: file });
    setBusy(false);
    if (!r.ok) { setMsg((await r.json().catch(() => ({}))).message || "Couldn't use that picture"); return; }
    setMsg("Cover changed."); onSaved();
  }

  async function lookup() {
    setBusy(true); setMsg(""); setHits(null);
    const r = await fetch(`/api/openlibrary/search?${new URLSearchParams(q)}`);
    setBusy(false);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setMsg(d.message || "Search failed"); return; }
    setHits(d);
    if (!d.length) setMsg("Open Library has nothing by that title. Try fewer words.");
  }

  async function apply(h: OlHit) {
    setBusy(true); setMsg("");
    const r = await fetch(`/api/books/${book.id}/openlibrary`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: h.key, title: q.title, author: q.author, fields: [...pick] }),
    });
    setBusy(false);
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setMsg(d.message || "Couldn't fill it in"); return; }
    onSaved(); onClose();
  }

  async function del(file: boolean) {
    if (!confirm(file ? `Delete "${book.title}" and its file from the disk? Everyone's progress, highlights and ratings for it go too. This can't be undone.` : `Remove "${book.title}" from LunarPage? The file stays on disk, so the next scan will add it back.`)) return;
    setBusy(true);
    const r = await fetch(`/api/books/${book.id}${file ? "?file=1" : ""}`, { method: "DELETE" });
    setBusy(false);
    if (!r.ok) { setMsg((await r.json().catch(() => ({}))).message || "Couldn't delete"); return; }
    onDeleted();
  }

  return (
    <Modal title="Edit book" onClose={onClose} footer={tab === "details" ? <>
      <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" onClick={save} disabled={busy}>Save</button>
    </> : undefined}>
      <div className="tabs">
        <button className={`tab ${tab === "details" ? "active" : ""}`} onClick={() => setTab("details")}>Details</button>
        <button className={`tab ${tab === "lookup" ? "active" : ""}`} onClick={() => setTab("lookup")}>Fill in from Open Library</button>
        <button className={`tab ${tab === "danger" ? "active" : ""}`} onClick={() => setTab("danger")}>Delete</button>
      </div>
      {msg && <p className="form-hint" style={{ color: "var(--accent-cyan)", marginBottom: 10 }}>{msg}</p>}

      {tab === "details" && (
        <div className="form-stack">
          {field("title", "Title")}
          {field("author", "Author")}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 110px", gap: 10 }}>
            {field("series", "Series", { placeholder: "None" })}
            {field("series_index", "Number", { inputMode: "decimal", placeholder: "1" })}
          </div>
          <div className="form-group">
            <label className="form-label">Description</label>
            <textarea className="form-textarea" rows={6} value={f.description} onChange={e => setF({ ...f, description: e.target.value })} />
          </div>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
            {field("published", "Published", { placeholder: "2023 or 2023-05-02" })}
            {field("publisher", "Publisher")}
            {field("isbn", "ISBN")}
            {field("language", "Language", { placeholder: "en" })}
          </div>
          {field("tags", "Tags", { placeholder: "Fantasy, Romance" })}
          <div className="form-group">
            <label className="form-label">Cover</label>
            <input ref={fileRef} type="file" accept="image/jpeg,image/png,image/webp,image/gif" hidden onChange={e => { const x = e.target.files?.[0]; if (x) uploadCover(x); e.target.value = ""; }} />
            <button className="btn btn-secondary btn-sm" onClick={() => fileRef.current?.click()} disabled={busy}><Icon name="image" size={14} /> Upload a picture</button>
            <span className="form-hint" style={{ marginLeft: 8 }}>or find one in the Open Library tab</span>
          </div>
          <p className="form-hint">Changes here stay even if the file is read again. The file itself isn&apos;t changed.</p>
        </div>
      )}

      {tab === "lookup" && (
        <div className="form-stack">
          <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr auto", gap: 8, alignItems: "end" }}>
            <div className="form-group"><label className="form-label">Title</label><input className="form-input" value={q.title} onChange={e => setQ({ ...q, title: e.target.value })} onKeyDown={e => e.key === "Enter" && lookup()} /></div>
            <div className="form-group"><label className="form-label">Author</label><input className="form-input" value={q.author} onChange={e => setQ({ ...q, author: e.target.value })} onKeyDown={e => e.key === "Enter" && lookup()} /></div>
            <button className="btn btn-primary" onClick={lookup} disabled={busy || !q.title.trim()}><Icon name="search" size={14} /> Find</button>
          </div>
          <div className="chip-row">
            {FIELDS.map(([k, l]) => (
              <button key={k} className={`filter-chip ${pick.has(k) ? "filter-chip--active" : ""}`} onClick={() => { const n = new Set(pick); if (n.has(k)) n.delete(k); else n.add(k); setPick(n); }}>{pick.has(k) ? "✓ " : ""}{l}</button>
            ))}
          </div>
          <p className="form-hint">Pick what to take from the match, then choose the match. Anything unticked stays as it is.</p>
          {busy && <div className="loading">Asking Open Library…</div>}
          {hits?.map(h => (
            <div key={h.key} className="search-result" style={{ display: "flex", gap: 12, alignItems: "center", padding: "10px 0", borderTop: "1px solid var(--border)" }}>
              <div className="cover" style={{ width: 54, flexShrink: 0 }}>{h.cover ? <img src={h.cover} alt="" /> : <div className="cover-blank"><span>no cover</span></div>}</div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ display: "block" }}>{h.title}</b>
                <span className="form-hint">{[h.author, h.year, h.publisher, h.editions ? `${h.editions} editions` : ""].filter(Boolean).join(" · ")}</span>
              </div>
              <button className="btn btn-secondary btn-sm" onClick={() => apply(h)} disabled={busy}>Use this</button>
            </div>
          ))}
        </div>
      )}

      {tab === "danger" && (
        <div className="form-stack">
          <p>Remove it from the list only, or delete the file from the library folder too.</p>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
            <button className="btn btn-secondary" onClick={() => del(false)} disabled={busy}>Remove from LunarPage</button>
            <button className="btn btn-danger" onClick={() => del(true)} disabled={busy}><Icon name="trash" size={14} /> Delete the file too</button>
          </div>
        </div>
      )}
    </Modal>
  );
}
