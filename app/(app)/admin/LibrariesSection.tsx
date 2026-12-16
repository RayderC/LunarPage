"use client";

import { useEffect, useState } from "react";
import Icon from "@/app/components/Icon";

interface Lib { id: number; name: string; path: string; books: number; missing: number; exists: boolean }

/** The book folders, and a scan button. */
export default function LibrariesSection() {
  const [libs, setLibs] = useState<Lib[] | null>(null);
  const [scan, setScan] = useState<string>("");
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState("");
  const [dir, setDir] = useState("");
  const [err, setErr] = useState("");
  const load = () => fetch("/api/admin/libraries").then(r => r.json()).then(setLibs).catch(() => {});
  useEffect(() => { load(); }, []);

  async function runScan() {
    setScan("Scanning…");
    const r = await fetch("/api/scan", { method: "POST" });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) { setScan(d.message || "The scan failed"); return; }
    const parts = [`${d.added} new`, `${d.updated} changed`, `${d.missing} gone missing`];
    setScan(`Done: ${parts.join(", ")}.${d.errors?.length ? ` ${d.errors.length} couldn't be read: ${d.errors.slice(0, 3).map((e: { file: string; error: string }) => `${e.file} (${e.error})`).join("; ")}` : ""}`);
    load();
  }
  async function add() {
    setErr("");
    const r = await fetch("/api/admin/libraries", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, path: dir }) });
    if (!r.ok) { setErr((await r.json().catch(() => ({}))).message || "Couldn't add it"); return; }
    setAdding(false); setName(""); setDir(""); load();
  }
  async function remove(l: Lib) {
    if (!confirm(`Forget the "${l.name}" library? Its ${l.books} books leave LunarPage with everyone's progress in them. The files stay on disk.`)) return;
    const r = await fetch(`/api/admin/libraries?id=${l.id}`, { method: "DELETE" });
    if (!r.ok) alert((await r.json().catch(() => ({}))).message || "Couldn't remove it");
    load();
  }

  return (
    <div className="card admin-card" id="libraries">
      <h2 className="section-title">Libraries</h2>
      <p className="settings-hint">Folders of EPUBs and PDFs. LunarPage reads them where they are, checks for changes every 30 minutes, and puts new books in as Author/Title by Author.</p>
      <div className="row-list" style={{ marginTop: 12 }}>
        {libs?.map(l => (
          <div key={l.id} className="row-card" style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <b>{l.name}</b> <span className="settings-hint">{l.path}</span>
              <div className="settings-hint">{l.books} books{l.missing ? ` · ${l.missing} missing (file gone)` : ""}{!l.exists && <span className="form-error"> · folder not found</span>}</div>
            </div>
            {libs.length > 1 && <button className="btn btn-ghost btn-icon" onClick={() => remove(l)} aria-label="Remove"><Icon name="trash" size={14} /></button>}
          </div>
        ))}
      </div>
      {adding ? (
        <div className="form-stack" style={{ marginTop: 12 }}>
          <input className="form-input" placeholder="Name, e.g. Kids" value={name} onChange={e => setName(e.target.value)} />
          <input className="form-input" placeholder="Folder inside the container, e.g. /EBooks2" value={dir} onChange={e => setDir(e.target.value)} />
          {err && <p className="form-error">{err}</p>}
          <div style={{ display: "flex", gap: 8 }}><button className="btn btn-primary btn-sm" onClick={add} disabled={!name.trim() || !dir.trim()}>Add</button><button className="btn btn-ghost btn-sm" onClick={() => setAdding(false)}>Cancel</button></div>
        </div>
      ) : (
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap", alignItems: "center" }}>
          <button className="btn btn-secondary btn-sm" onClick={runScan} disabled={scan === "Scanning…"}><Icon name="refresh" size={14} /> Scan now</button>
          <button className="btn btn-ghost btn-sm" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> Add a library</button>
          {scan && <span className="settings-hint" role="status">{scan}</span>}
        </div>
      )}
    </div>
  );
}
