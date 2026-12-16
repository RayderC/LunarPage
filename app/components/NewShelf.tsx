"use client";

import { useState } from "react";
import Modal from "@/app/components/Modal";

const send = (url: string, method: string, body?: unknown) =>
  fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined });

export default function NewShelf({ kind, bookId, onClose, onDone }: { kind: "collection" | "list"; bookId?: number; onClose: () => void; onDone: (id: number) => void }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    setBusy(true);
    const r = await send("/api/shelves", "POST", { kind, name, bookId });
    setBusy(false);
    if (!r.ok) { alert((await r.json().catch(() => ({}))).message || "Couldn't make it"); return; }
    onDone((await r.json()).id); onClose();
  };
  return (
    <Modal title={kind === "list" ? "New reading list" : "New collection"} onClose={onClose} footer={<>
      <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
      <button className="btn btn-primary" disabled={!name.trim() || busy} onClick={save}>Make it</button>
    </>}>
      <input className="form-input" value={name} onChange={e => setName(e.target.value)} placeholder={kind === "list" ? "e.g. Summer 2027" : "e.g. Comfort reads"} autoFocus onKeyDown={e => { if (e.key === "Enter" && name.trim()) save(); }} />
      <p className="form-hint">{kind === "list" ? "A reading list keeps books in the order you set." : "A collection is a group of books in any order."} Only you see it.</p>
    </Modal>
  );
}
