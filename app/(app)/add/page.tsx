"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { AdminsOnly } from "@/app/components/AdminsOnly";
import Icon from "@/app/components/Icon";
import { useMe } from "@/app/components/MeContext";

interface Hit { md5: string; title: string; author: string; ext: string; size?: string; language?: string; year?: string; publisher?: string; series?: string; pages?: number; alts: string[]; via: string; have: number | null }
interface Lib { id: number; name: string }
interface UpRow { key: string; file: File; status: "ready" | "sending" | "done" | "error"; sent: number; message: string; bookId?: number }

const PIECE = 32 * 1024 * 1024;
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

/** Admins: find books on Anna's Archive / Libgen and queue them, or upload your own EPUBs and PDFs. */
export default function AddPage() {
  const me = useMe();
  const [tab, setTab] = useState<"search" | "upload">("search");
  const [libs, setLibs] = useState<Lib[]>([]);
  const [lib, setLib] = useState<number | null>(null);
  useEffect(() => {
    if (!me.isAdmin) return;
    fetch("/api/admin/libraries").then(r => r.json()).then((l: Lib[]) => { setLibs(l); setLib(l[0]?.id ?? null); }).catch(() => {});
  }, [me.isAdmin]);
  if (!me.isAdmin) return <AdminsOnly />;

  return (
    <div className="page page-wide">
      <div className="dash-header">
        <div><h1 className="dash-title">Add books</h1><p className="dash-subtitle">Find and download, or upload your own</p></div>
        {libs.length > 1 && (
          <select className="form-select" value={lib ?? ""} onChange={e => setLib(Number(e.target.value))} style={{ width: "auto" }} aria-label="Library">
            {libs.map(l => <option key={l.id} value={l.id}>Into {l.name}</option>)}
          </select>
        )}
      </div>
      <div className="tabs">
        <button className={`tab ${tab === "search" ? "active" : ""}`} onClick={() => setTab("search")}>Find a book</button>
        <button className={`tab ${tab === "upload" ? "active" : ""}`} onClick={() => setTab("upload")}>Upload files</button>
      </div>
      {tab === "search" ? <Search lib={lib} /> : <Upload lib={lib} />}
    </div>
  );
}

function Search({ lib }: { lib: number | null }) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [queued, setQueued] = useState<Record<string, number>>({});

  async function search(e?: React.FormEvent) {
    e?.preventDefault();
    if (q.trim().length < 2) return;
    setBusy(true); setErr(""); setHits(null);
    const r = await fetch(`/api/search?q=${encodeURIComponent(q.trim())}`);
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    if (!r.ok) { setErr(d.message || "The search didn't work"); return; }
    setHits(d);
  }

  async function get(h: Hit) {
    const r = await fetch("/api/downloads", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: h.title, author: h.author, md5s: [h.md5, ...h.alts], ext: h.ext, libraryId: lib }),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { alert(d.message || "Couldn't queue it"); return; }
    setQueued(x => ({ ...x, [h.md5]: d.id }));
  }

  return (
    <>
      <form onSubmit={search} style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <input className="form-input" value={q} onChange={e => setQ(e.target.value)} placeholder="Title, author or ISBN — e.g. Onyx Storm Yarros" autoFocus style={{ flex: 1 }} />
        <button className="btn btn-primary" disabled={busy || q.trim().length < 2}><Icon name="search" size={16} /> {busy ? "Searching…" : "Search"}</button>
      </form>
      <p className="settings-hint" style={{ marginBottom: 16 }}>Searches Anna&apos;s Archive (or Library Genesis when Anna&apos;s blocks the server) for EPUBs and PDFs. Copies of the same book are grouped; if one copy won&apos;t download, the others are tried.</p>
      {busy && <div className="loading">Searching… this can take up to half a minute.</div>}
      {err && <p className="form-error">{err}</p>}
      {hits && !hits.length && <div className="empty-state"><p className="empty-title">Nothing found</p><p className="empty-desc">Try the title alone, or the author&apos;s surname and one word of the title.</p></div>}
      <div className="row-list">
        {hits?.map(h => (
          <div key={h.md5} className="row-card" style={{ display: "flex", gap: 12, alignItems: "center" }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b style={{ display: "block" }}>{h.title}</b>
              <span className="settings-hint">
                {[h.author, h.series, h.year, h.language, h.ext.toUpperCase(), h.size, h.pages ? `${h.pages} pages` : "", h.publisher].filter(Boolean).join(" · ")}
                {h.alts.length > 0 && ` · ${h.alts.length + 1} copies`}
              </span>
            </div>
            {h.have && <Link href={`/book/${h.have}`} className="badge badge-green">In library</Link>}
            {queued[h.md5]
              ? <Link href="/downloads" className="btn btn-secondary btn-sm"><Icon name="check" size={14} /> Queued</Link>
              : <button className="btn btn-primary btn-sm" onClick={() => get(h)}><Icon name="download" size={14} /> Get</button>}
          </div>
        ))}
      </div>
    </>
  );
}

function Upload({ lib }: { lib: number | null }) {
  const [rows, setRows] = useState<UpRow[]>([]);
  const [over, setOver] = useState(false);
  const [running, setRunning] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const cancel = useRef({ cancelled: false, uploadId: "" });

  const add = (files: FileList | File[]) => {
    const ok = [...files].filter(f => /\.(epub|pdf)$/i.test(f.name));
    if (ok.length < [...files].length) alert("Only EPUB and PDF files can be added. The others were left out.");
    setRows(r => [...r, ...ok.map(f => ({ key: crypto.randomUUID(), file: f, status: "ready" as const, sent: 0, message: "" }))]);
  };
  const update = (key: string, p: Partial<UpRow>) => setRows(prev => prev.map(r => (r.key === key ? { ...r, ...p } : r)));

  async function sendFile(file: File, onSent: (n: number) => void): Promise<string> {
    const id = crypto.randomUUID();
    cancel.current.uploadId = id;
    let offset = 0, fails = 0;
    const base = `/api/upload/chunk?id=${id}&total=${file.size}&name=${encodeURIComponent(file.name)}`;
    while (offset < file.size || file.size === 0) {
      if (cancel.current.cancelled) throw new Error("Cancelled");
      const end = Math.min(offset + PIECE, file.size);
      let r: Response;
      try {
        r = await fetch(`${base}&offset=${offset}`, { method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: file.slice(offset, end) });
      } catch {
        if (++fails > 6) throw new Error("Lost the connection to the server");
        await sleep(1000 * fails);
        continue;
      }
      const d = await r.json().catch(() => ({}));
      if (r.ok) { fails = 0; offset = d.received ?? end; onSent(offset); if (d.done) return id; continue; }
      if (r.status === 409 && typeof d.received === "number") { offset = d.received; onSent(offset); continue; }
      if (r.status === 423 || r.status >= 500) { if (++fails > 6) throw new Error(d.message || `The server said ${r.status}`); await sleep(1500 * fails); continue; }
      throw new Error(d.message || `Upload refused (${r.status})`);
    }
    throw new Error("Empty file");
  }

  async function start() {
    setRunning(true);
    cancel.current = { cancelled: false, uploadId: "" };
    for (const row of rows.filter(r => r.status === "ready" || r.status === "error")) {
      if (cancel.current.cancelled) break;
      update(row.key, { status: "sending", message: "", sent: 0 });
      try {
        const id = await sendFile(row.file, n => update(row.key, { sent: n }));
        update(row.key, { message: "Reading it…" });
        const r = await fetch("/api/upload/import", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ uploadId: id, libraryId: lib }) });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.message || "Couldn't add it");
        update(row.key, { status: "done", bookId: d.id, message: d.duplicate ? "Already in the library" : "Added" });
      } catch (e) {
        update(row.key, { status: "error", message: (e as Error).message });
      }
    }
    setRunning(false);
  }

  return (
    <>
      <div className={`drop-zone ${over ? "drop-zone--over" : ""}`} onClick={() => input.current?.click()}
        onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
        onDrop={e => { e.preventDefault(); setOver(false); add(e.dataTransfer.files); }}
        style={{ padding: 30, textAlign: "center", cursor: "pointer", marginBottom: 16 }}>
        <Icon name="upload" size={28} />
        <p style={{ marginTop: 8 }}>Drop EPUB or PDF files here, or click to pick them</p>
        <p className="settings-hint">Each goes into the library as Author/Title by Author, using the book&apos;s own details.</p>
        <input ref={input} type="file" multiple accept=".epub,.pdf,application/epub+zip,application/pdf" hidden onChange={e => { if (e.target.files) add(e.target.files); e.target.value = ""; }} />
      </div>
      {rows.length > 0 && (
        <>
          <div className="row-list" style={{ marginBottom: 14 }}>
            {rows.map(r => (
              <div key={r.key} className="row-card" style={{ display: "flex", gap: 12, alignItems: "center" }}>
                <Icon name="file" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{r.file.name}</div>
                  <span className={r.status === "error" ? "form-error" : "settings-hint"}>
                    {r.status === "sending" && !r.message ? `Sending… ${Math.round((r.sent / Math.max(1, r.file.size)) * 100)}%` : r.message || `${(r.file.size / 1e6).toFixed(1)} MB`}
                  </span>
                </div>
                {r.bookId && <Link href={`/book/${r.bookId}`} className="btn btn-ghost btn-sm">Open</Link>}
                {r.status === "ready" && !running && <button className="btn btn-ghost btn-icon" onClick={() => setRows(x => x.filter(y => y.key !== r.key))} aria-label="Remove"><Icon name="close" size={14} /></button>}
              </div>
            ))}
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <button className="btn btn-primary" onClick={start} disabled={running || !rows.some(r => r.status === "ready" || r.status === "error")}><Icon name="upload" size={16} /> {running ? "Adding…" : "Add to library"}</button>
            {running && <button className="btn btn-ghost" onClick={() => { cancel.current.cancelled = true; const id = cancel.current.uploadId; if (id) fetch(`/api/upload/chunk?id=${id}`, { method: "DELETE" }).catch(() => {}); }}>Stop</button>}
            {!running && rows.some(r => r.status === "done") && <button className="btn btn-ghost" onClick={() => setRows(x => x.filter(y => y.status !== "done"))}>Clear finished</button>}
          </div>
        </>
      )}
    </>
  );
}
