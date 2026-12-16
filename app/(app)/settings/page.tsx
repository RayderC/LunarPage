"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { SignInsCard } from "@/app/components/OpsCards";

export default function ProfilePage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [newEmail, setNewEmail] = useState("");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);

  // Reading apps (OPDS) and followed authors
  const [opdsKey, setOpdsKey] = useState("");
  const [noPassword, setNoPassword] = useState(false);
  const [follows, setFollows] = useState<string[]>([]);
  const [newFollow, setNewFollow] = useState("");

  // Push notifications
  const [vapidKey, setVapidKey] = useState("");
  const [notifSubscribed, setNotifSubscribed] = useState(false);
  const [notifSupported, setNotifSupported] = useState(false);
  const [notifBusy, setNotifBusy] = useState(false);
  const [notifError, setNotifError] = useState("");
  const [notifTestResult, setNotifTestResult] = useState<{ text: string; ok: boolean } | null>(null);
  const [isIOS, setIsIOS] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);

  useEffect(() => {
    fetch("/api/profile")
      .then((r) => {
        if (r.status === 401) { router.push("/login"); return null; }
        return r.ok ? r.json() : null;
      })
      .then((data) => {
        if (data) {
          setUsername(data.username || "");
          setEmail(data.email || "");
          setNewEmail(data.email || "");
          setOpdsKey(data.opds_key || "");
          setNoPassword(!!data.no_password);
        }
        setLoading(false);
      })
      .catch(() => setLoading(false));

    fetch("/api/authors/follow").then(r => (r.ok ? r.json() : [])).then(setFollows).catch(() => {});
    setNotifSupported("serviceWorker" in navigator && "PushManager" in window);
    const ua = navigator.userAgent;
    const iosDevice = /iphone|ipad|ipod/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    setIsIOS(iosDevice);
    setIsStandalone(
      window.matchMedia("(display-mode: standalone)").matches ||
      !!(navigator as { standalone?: boolean }).standalone
    );
    fetch("/api/push/subscribe")
      .then((r) => r.ok ? r.json() : null)
      .then(async (d) => {
        if (!d) return;
        setVapidKey(d.publicKey);
        setNotifSubscribed(d.subscribed);
        // Cache the VAPID key so the service worker can resubscribe on
        // pushsubscriptionchange without a roundtrip to the server.
        if ("serviceWorker" in navigator && "caches" in window) {
          try {
            const cache = await caches.open("lunarpage-v1");
            await cache.put("/__vapid_key", new Response(d.publicKey, { headers: { "Content-Type": "text/plain" } }));
          } catch { /* non-fatal */ }
        }
        // If the local browser subscription's endpoint drifted from what the
        // server has, re-bind it. iOS silently rotates endpoints.
        if (d.subscribed && "serviceWorker" in navigator) {
          try {
            const reg = await navigator.serviceWorker.ready;
            const sub = await reg.pushManager.getSubscription();
            if (sub) {
              const json = sub.toJSON();
              await fetch("/api/push/subscribe", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
              });
            } else {
              setNotifSubscribed(false);
            }
          } catch { /* non-fatal */ }
        }
      })
      .catch(() => {});
  }, [router]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    if (newPassword && newPassword !== confirmPassword) { setMsg({ text: "Passwords do not match", ok: false }); return; }
    if (newPassword && newPassword.length < 8) { setMsg({ text: "Password must be at least 8 characters", ok: false }); return; }
    if (newPassword && !currentPassword) { setMsg({ text: "Enter your current password to set a new one", ok: false }); return; }
    setSaving(true); setMsg(null);
    try {
      const body: Record<string, string> = {};
      if (newEmail !== email) body.email = newEmail;
      if (newPassword) { body.password = newPassword; body.currentPassword = currentPassword; }
      if (Object.keys(body).length === 0) { setMsg({ text: "No changes to save", ok: false }); setSaving(false); return; }
      const r = await fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await r.json();
      if (r.ok) { setMsg({ text: "Profile updated", ok: true }); setEmail(newEmail); setCurrentPassword(""); setNewPassword(""); setConfirmPassword(""); }
      else { setMsg({ text: data.message || "Update failed", ok: false }); }
    } catch { setMsg({ text: "Network error", ok: false }); }
    setSaving(false);
  }

  async function makeKey() {
    if (opdsKey && !confirm("Make a new key? Reading apps using the old one will need the new one.")) return;
    const r = await fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ newOpdsKey: true }) });
    if (r.ok) { const d = await (await fetch("/api/profile")).json(); setOpdsKey(d.opds_key || ""); }
  }

  async function follow(method: "PUT" | "DELETE", author: string) {
    const r = await fetch(method === "PUT" ? "/api/authors/follow" : `/api/authors/follow?author=${encodeURIComponent(author)}`, {
      method, headers: method === "PUT" ? { "Content-Type": "application/json" } : undefined, body: method === "PUT" ? JSON.stringify({ author }) : undefined,
    });
    if (r.ok) setFollows(await r.json());
    setNewFollow("");
  }

  async function toggleNotifications() {
    if (!notifSupported || !vapidKey || notifBusy) return;
    setNotifBusy(true);
    setNotifError("");
    setNotifTestResult(null);
    try {
      const reg = await navigator.serviceWorker.ready;
      if (notifSubscribed) {
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await sub.unsubscribe();
          await fetch("/api/push/subscribe", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        }
        setNotifSubscribed(false);
      } else {
        const perm = await Notification.requestPermission();
        if (perm === "denied") { setNotifError("Notifications are blocked in your browser. Allow them in browser settings and try again."); setNotifBusy(false); return; }
        if (perm !== "granted") { setNotifBusy(false); return; }
        const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidKey) });
        const json = sub.toJSON();
        const r = await fetch("/api/push/subscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }) });
        if (!r.ok) {
          const d = await r.json().catch(() => ({}));
          setNotifError(d.message || "Failed to save subscription — try again.");
          setNotifBusy(false);
          return;
        }
        setNotifSubscribed(true);
      }
    } catch (e) {
      const msg = (e as Error).message || "Unknown error";
      if (msg.includes("pushManager") || msg.includes("secure") || msg.includes("https")) {
        setNotifError("Push notifications require HTTPS. Access this site over https:// to use notifications.");
      } else {
        setNotifError(`Failed: ${msg}`);
      }
    }
    setNotifBusy(false);
  }

  async function sendTestNotification() {
    setNotifTestResult(null);
    try {
      const r = await fetch("/api/push/test", { method: "POST" });
      const d = await r.json().catch(() => ({}));
      setNotifTestResult({ text: r.ok ? "Test notification sent — check your device." : (d.message || "Failed"), ok: r.ok });
    } catch {
      setNotifTestResult({ text: "Network error", ok: false });
    }
  }

  if (loading) return (
    <div className="loading">Loading…</div>
  );

  return (
    <div>
      <div className="page page-narrow">
        <div className="dash-header">
          <div>
            <h1 className="dash-title">Settings</h1>
            <p className="dash-subtitle">Your account, reading apps, authors you follow, and notifications.</p>
          </div>
        </div>

        {/* Account details */}
        <div className="card" style={{ padding: "28px", marginBottom: "24px" }}>
          <div style={{ marginBottom: "24px" }}>
            <div style={{ fontSize: "11px", color: "var(--text-subtle)", textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: "4px" }}>Username</div>
            <div style={{ fontFamily: "var(--font-mono)", fontSize: "15px", color: "var(--text)" }}>{username}</div>
          </div>
          <form onSubmit={handleSave} style={{ display: "flex", flexDirection: "column", gap: "18px" }}>
            <div>
              <label className="form-label" htmlFor="email">Email address</label>
              <input id="email" type="email" className="form-input" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} placeholder="your@email.com" style={{ marginTop: "6px" }} />
            </div>
            <div style={{ borderTop: "1px solid var(--border)", paddingTop: "18px" }}>
              <p style={{ fontSize: "12px", color: "var(--text-subtle)", marginBottom: "14px" }}>Leave password fields blank to keep your current password.</p>
              <div style={{ display: "flex", flexDirection: "column", gap: "12px" }}>
                <div><label className="form-label" htmlFor="cpw">Current password</label><input id="cpw" type="password" className="form-input" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder="Required to change password" style={{ marginTop: "6px" }} /></div>
                <div><label className="form-label" htmlFor="npw">New password</label><input id="npw" type="password" className="form-input" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Min 8 characters" style={{ marginTop: "6px" }} /></div>
                <div><label className="form-label" htmlFor="cpw2">Confirm password</label><input id="cpw2" type="password" className="form-input" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Confirm new password" style={{ marginTop: "6px" }} /></div>
              </div>
            </div>
            {msg && <p style={{ fontSize: "13px", color: msg.ok ? "var(--success)" : "var(--danger)" }}>{msg.text}</p>}
            <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? "Saving…" : "Save changes"}</button>
          </form>
        </div>

        <SignInsCard />

        {/* OPDS: read the library in other apps */}
        <div className="card" style={{ padding: "28px", marginBottom: "24px" }}>
          <h2 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "6px" }}>Reading apps (OPDS)</h2>
          <p style={{ fontSize: "12px", color: "var(--text-subtle)", marginBottom: "12px", lineHeight: 1.6 }}>
            Browse and download your books in apps like KOReader, Moon+ Reader, Thorium, Panels or Yomu. In the app, add an OPDS catalog with
            the address below. Apps that ask for a username and password: use <b>{username}</b> and your key{noPassword ? "" : " (or your password)"}.
            Apps that don&apos;t: use the address with the key in it.
          </p>
          {opdsKey ? (
            <div className="form-stack">
              <div><label className="form-label">Address</label><code className="update-cmd" style={{ display: "block", userSelect: "all", wordBreak: "break-all" }}>{typeof window !== "undefined" ? window.location.origin : ""}/opds</code></div>
              <div><label className="form-label">Your key</label><code className="update-cmd" style={{ display: "block", userSelect: "all", wordBreak: "break-all" }}>{opdsKey}</code></div>
              <div><label className="form-label">Address with the key in it</label><code className="update-cmd" style={{ display: "block", userSelect: "all", wordBreak: "break-all" }}>{typeof window !== "undefined" ? window.location.origin : ""}/opds/k/{opdsKey}</code></div>
              <p style={{ fontSize: "11px", color: "var(--text-subtle)" }}>Anyone with the key can read your library, so keep it to yourself. Make a new one if it gets out.</p>
              <div><button className="btn btn-ghost btn-sm" onClick={makeKey}>Make a new key</button></div>
            </div>
          ) : <button className="btn btn-primary" onClick={makeKey}>Make my key</button>}
        </div>

        {/* Authors */}
        <div className="card" style={{ padding: "28px", marginBottom: "24px" }}>
          <h2 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "6px" }}>Authors you follow</h2>
          <p style={{ fontSize: "12px", color: "var(--text-subtle)", marginBottom: "12px", lineHeight: 1.5 }}>
            When a new book by one of them is added to the library, you get a notification (turn them on below).
          </p>
          <div className="chip-row">
            {follows.map(a => <button key={a} className="filter-chip filter-chip--active" onClick={() => follow("DELETE", a)} title="Unfollow">{a} ✕</button>)}
            {!follows.length && <span style={{ fontSize: "12px", color: "var(--text-subtle)" }}>Nobody yet. You can also follow from an author&apos;s page in the library.</span>}
          </div>
          <form onSubmit={e => { e.preventDefault(); if (newFollow.trim()) follow("PUT", newFollow.trim()); }} style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <input className="form-input" value={newFollow} onChange={e => setNewFollow(e.target.value)} placeholder="Author's name" />
            <button className="btn btn-secondary" disabled={!newFollow.trim()}>Follow</button>
          </form>
        </div>

        {/* Push notifications */}
        <div className="card" style={{ padding: "28px" }}>
          <h2 style={{ fontSize: "15px", fontWeight: 700, marginBottom: "6px" }}>Notifications</h2>
          <p style={{ fontSize: "12px", color: "var(--text-subtle)", marginBottom: "16px", lineHeight: 1.5 }}>
            Get a notification on this device when a book by an author you follow arrives.
          </p>

          {/* iOS not installed as PWA */}
          {isIOS && !isStandalone && (
            <div style={{ background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.3)", borderRadius: "8px", padding: "12px 14px" }}>
              <p style={{ fontSize: "13px", color: "#fbbf24", fontWeight: 600, marginBottom: "4px" }}>Add to Home Screen required</p>
              <p style={{ fontSize: "12px", color: "var(--text-subtle)", lineHeight: 1.6 }}>
                iOS only supports push notifications for installed apps. Tap the <strong style={{ color: "var(--text)" }}>Share</strong> button in Safari, then choose <strong style={{ color: "var(--text)" }}>Add to Home Screen</strong>. Open the app from your Home Screen and come back here to enable notifications.
              </p>
            </div>
          )}

          {/* Supported and keys available */}
          {notifSupported && vapidKey && (
            <>
              <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                <button className={`btn ${notifSubscribed ? "btn-ghost" : "btn-primary"}`} onClick={toggleNotifications} disabled={notifBusy}>
                  {notifBusy ? "Working…" : notifSubscribed ? "Disable notifications" : "Enable notifications"}
                </button>
                {notifSubscribed && (
                  <button className="btn btn-ghost btn-sm" onClick={sendTestNotification}>
                    Send test
                  </button>
                )}
              </div>
              {notifSubscribed && <p style={{ fontSize: "11px", color: "var(--accent-cyan)", marginTop: "10px" }}>✓ Notifications enabled on this device</p>}
              {notifError && <p style={{ fontSize: "12px", color: "var(--danger)", marginTop: "10px" }}>{notifError}</p>}
              {notifTestResult && <p style={{ fontSize: "12px", color: notifTestResult.ok ? "var(--success)" : "var(--danger)", marginTop: "10px" }}>{notifTestResult.text}</p>}
            </>
          )}

          {/* Not supported (non-iOS) */}
          {!notifSupported && !isIOS && (
            <p style={{ fontSize: "12px", color: "var(--text-subtle)" }}>
              Your browser does not support push notifications. Try Chrome or Edge.
            </p>
          )}

          {/* Keys missing */}
          {notifSupported && !vapidKey && (
            <p style={{ fontSize: "12px", color: "var(--danger)" }}>Push keys not available — check server logs.</p>
          )}
        </div>
      </div>
    </div>
  );
}

function urlBase64ToUint8Array(base64String: string): ArrayBuffer {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, "+").replace(/_/g, "/");
  const raw = window.atob(base64);
  const buf = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) buf[i] = raw.charCodeAt(i);
  return buf.buffer;
}
