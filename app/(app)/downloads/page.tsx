"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { AdminsOnly } from "@/app/components/AdminsOnly";
import Icon from "@/app/components/Icon";
import { useMe } from "@/app/components/MeContext";

interface Job { id: number; title: string; author: string; status: string; error_message: string; progress_pct: number; book_id: number | null; added_at: string; updated_at: string }

const LABEL: Record<string, string> = { queued: "Waiting", downloading: "Downloading", done: "Done", failed: "Failed", cancelled: "Cancelled" };

/** Admins: the download queue. */
export default function DownloadsPage() {
  const me = useMe();
  const [jobs, setJobs] = useState<Job[] | null>(null);
  const load = () => fetch("/api/downloads").then(r => (r.ok ? r.json() : [])).then(setJobs).catch(() => {});
  useEffect(() => {
    if (!me.isAdmin) return;
    load();
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
  }, [me.isAdmin]);
  if (!me.isAdmin) return <AdminsOnly />;

  const act = async (id: number, action: string) => { await fetch(`/api/downloads/${id}?action=${action}`, { method: "POST" }); load(); };
  const drop = async (id: number) => { await fetch(`/api/downloads/${id}`, { method: "DELETE" }); load(); };

  return (
    <div className="page page-wide">
      <div className="dash-header">
        <div><h1 className="dash-title">Downloads</h1><p className="dash-subtitle">One book at a time, in order</p></div>
        <div style={{ display: "flex", gap: 8 }}>
          <Link href="/add" className="btn btn-primary btn-sm"><Icon name="plus" size={14} /> Add books</Link>
          {jobs?.some(j => ["done", "failed", "cancelled"].includes(j.status)) && <button className="btn btn-ghost btn-sm" onClick={async () => { await fetch("/api/downloads?finished=1", { method: "DELETE" }); load(); }}>Clear finished</button>}
        </div>
      </div>
      {!jobs ? <div className="loading">Loading…</div> : !jobs.length ? (
        <div className="empty-state"><p className="empty-title">Nothing downloading</p><p className="empty-desc"><Link href="/add" className="text-link">Find a book</Link> to get started.</p></div>
      ) : (
        <div className="row-list">
          {jobs.map(j => (
            <div key={j.id} className="row-card" style={{ display: "flex", gap: 12, alignItems: "center" }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <b style={{ display: "block" }}>{j.title}</b>
                <span className="settings-hint">{j.author}{j.author ? " · " : ""}{LABEL[j.status] ?? j.status}{j.status === "downloading" ? ` · ${Math.round(j.progress_pct)}%` : ""}</span>
                {j.status === "downloading" && <div className="book-progress"><div className="bar" style={{ maxWidth: "none" }}><i style={{ width: `${j.progress_pct}%` }} /></div></div>}
                {j.error_message && <p className={j.status === "failed" ? "form-error" : "settings-hint"} style={{ marginTop: 4, overflowWrap: "anywhere" }}>{j.error_message}</p>}
              </div>
              {j.book_id && <Link href={`/book/${j.book_id}`} className="btn btn-secondary btn-sm">Open</Link>}
              {(j.status === "failed" || j.status === "cancelled") && <button className="btn btn-ghost btn-sm" onClick={() => act(j.id, "retry")}><Icon name="refresh" size={14} /> Retry</button>}
              {(j.status === "queued" || j.status === "downloading") && <button className="btn btn-ghost btn-sm" onClick={() => act(j.id, "cancel")}>Cancel</button>}
              {!["queued", "downloading"].includes(j.status) && <button className="btn btn-ghost btn-icon" onClick={() => drop(j.id)} aria-label="Remove from list"><Icon name="close" size={14} /></button>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
