"use client";

import { useEffect, useState } from "react";

interface Preview {
  found: boolean; error?: string; path: string; books: number; matched: number; unmatched: string[];
  users: { id: number; name: string; match: number | null; progress: number; ratings: number; want: number; collections: number; lists: number }[];
}

/** Bring reading progress, ratings, want-to-read and lists over from Kavita, into accounts that exist here. */
export default function KavitaSection() {
  const [p, setP] = useState<Preview | null>(null);
  const [users, setUsers] = useState<{ id: number; username: string }[]>([]);
  const [pairs, setPairs] = useState<Record<number, number | "">>({});
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/admin/kavita").then(r => r.json()).then((d: Preview) => {
      setP(d);
      setPairs(Object.fromEntries(d.users.map(u => [u.id, u.match ?? ""])));
    }).catch(() => {});
    fetch("/api/users").then(r => r.json()).then(setUsers).catch(() => {});
  }, []);
  if (!p || !p.found) return null; // Nothing to import from: no Kavita database mounted.

  async function run() {
    const chosen = Object.fromEntries(Object.entries(pairs).filter(([, v]) => v !== ""));
    if (!Object.keys(chosen).length) { setMsg("Pick a LunarPage account for at least one person."); return; }
    setBusy(true); setMsg("");
    const r = await fetch("/api/admin/kavita", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pairs: chosen }) });
    const d = await r.json().catch(() => ({}));
    setBusy(false);
    setMsg(r.ok ? `Imported: ${d.progress} reading positions, ${d.ratings} ratings, ${d.want} want-to-read, ${d.collections} collections, ${d.lists} reading lists.${d.skipped ? ` ${d.skipped} skipped (book not found here, or you already had progress in it).` : ""}` : d.message || "The import failed");
  }

  return (
    <div className="card admin-card" id="kavita">
      <h2 className="section-title">Import from Kavita</h2>
      {p.error ? <p className="form-error">{p.error}</p> : <>
        <p className="settings-hint">
          Found Kavita&apos;s database at {p.path}: {p.books} books, {p.matched} of them matched to books here.
          Pick which LunarPage account each Kavita person&apos;s reading goes into. No accounts are made; leave someone on &quot;Don&apos;t import&quot; to skip them.
          Where you already have progress in a book here, yours is kept. Kavita itself isn&apos;t changed.
        </p>
        <div className="row-list" style={{ marginTop: 12 }}>
          {p.users.map(u => (
            <div key={u.id} className="row-card" style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <div style={{ flex: 1, minWidth: 160 }}>
                <b>{u.name}</b> <span className="settings-hint">in Kavita</span>
                <div className="settings-hint">{u.progress} in progress · {u.ratings} rated · {u.want} want to read · {u.collections + u.lists} lists</div>
              </div>
              <select className="form-select" style={{ width: "auto" }} value={pairs[u.id] ?? ""} onChange={e => setPairs({ ...pairs, [u.id]: e.target.value ? Number(e.target.value) : "" })} aria-label={`LunarPage account for ${u.name}`}>
                <option value="">Don&apos;t import</option>
                {users.map(x => <option key={x.id} value={x.id}>→ {x.username}</option>)}
              </select>
            </div>
          ))}
        </div>
        {p.unmatched.length > 0 && <p className="settings-hint" style={{ marginTop: 8 }}>Not found here (their progress is skipped): {p.unmatched.join(", ")}</p>}
        <div style={{ display: "flex", gap: 10, alignItems: "center", marginTop: 12, flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-sm" onClick={run} disabled={busy}>{busy ? "Importing…" : "Import"}</button>
          {msg && <span className="settings-hint" role="status">{msg}</span>}
        </div>
      </>}
    </div>
  );
}
