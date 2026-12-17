"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "@/app/components/Icon";

export type Theme = "light" | "sepia" | "dark" | "black";
export interface Prefs {
  theme: Theme;
  fontSize: number;         // percent
  font: "publisher" | "serif" | "sans" | "mono";
  lineHeight: number;       // 0 = the book's own
  margin: number;           // px each side
  layout: "paged" | "two" | "scroll";
  pdfMode: "pages" | "scroll";
  align: "publisher" | "justify" | "left";
  pdfFit: "width" | "page";
}
export const DEFAULT_PREFS: Prefs = { theme: "dark", fontSize: 110, font: "publisher", lineHeight: 0, margin: 28, layout: "paged", align: "publisher", pdfFit: "width", pdfMode: "pages" };

export const THEME_COLORS: Record<Theme, { bg: string; fg: string; link: string }> = {
  light: { bg: "#fbfaf7", fg: "#1d1d1f", link: "#6d28d9" },
  sepia: { bg: "#f4ecd8", fg: "#3b2f22", link: "#7c3a12" },
  dark: { bg: "#16161d", fg: "#d8d8e0", link: "#a78bfa" },
  black: { bg: "#000000", fg: "#c8c8c8", link: "#a78bfa" },
};

export const HL_COLORS: Record<string, string> = {
  yellow: "rgba(250, 204, 21, .45)", green: "rgba(74, 222, 128, .4)", blue: "rgba(96, 165, 250, .4)", pink: "rgba(244, 114, 182, .42)", purple: "rgba(192, 132, 252, .42)",
};

/** Reader settings: saved to the account (so they follow you between devices) and kept locally for speed. */
export function usePrefs(): [Prefs, (p: Partial<Prefs>) => void] {
  const [prefs, setPrefs] = useState<Prefs>(() => {
    try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem("lp-reader") || "{}") }; } catch { return DEFAULT_PREFS; }
  });
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    fetch("/api/profile").then(r => (r.ok ? r.json() : null)).then(d => {
      if (d?.reader_prefs && Object.keys(d.reader_prefs).length) {
        setPrefs(p => ({ ...p, ...d.reader_prefs }));
        localStorage.setItem("lp-reader", JSON.stringify({ ...DEFAULT_PREFS, ...d.reader_prefs }));
      }
    }).catch(() => {});
  }, []);
  const update = useCallback((p: Partial<Prefs>) => {
    setPrefs(prev => {
      const next = { ...prev, ...p };
      localStorage.setItem("lp-reader", JSON.stringify(next));
      clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        fetch("/api/profile", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ readerPrefs: next }) }).catch(() => {});
      }, 800);
      return next;
    });
  }, []);
  return [prefs, update];
}

export type Locator = { part?: number; frac?: number; off?: number; page?: number };

/**
 * Saves the reading position (a moment after it stops changing, and when the page is hidden or closed) and
 * counts reading time: 30-second ticks while the page is visible and someone turned a page or scrolled in
 * the last 3 minutes.
 */
export function useProgress(bookId: number) {
  const pending = useRef<{ locator: Locator; percent: number } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const lastActive = useRef(0); // set when the reader opens (Date.now() is not allowed during render)

  const flush = useCallback((beacon = false) => {
    const p = pending.current;
    if (!p) return;
    pending.current = null;
    const body = JSON.stringify(p);
    if (beacon && navigator.sendBeacon) navigator.sendBeacon(`/api/books/${bookId}/progress`, new Blob([body], { type: "application/json" }));
    else fetch(`/api/books/${bookId}/progress`, { method: "PUT", headers: { "Content-Type": "application/json" }, body, keepalive: true }).catch(() => {});
  }, [bookId]);

  const save = useCallback((locator: Locator, percent: number) => {
    lastActive.current = Date.now();
    pending.current = { locator, percent: Math.max(0, Math.min(100, Math.round(percent * 100) / 100)) };
    clearTimeout(timer.current);
    timer.current = setTimeout(() => flush(), 1500);
  }, [flush]);

  const touch = useCallback(() => { lastActive.current = Date.now(); }, []);

  useEffect(() => {
    lastActive.current = Date.now(); // opening the book counts as activity
    const day = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
    const tick = setInterval(() => {
      if (document.visibilityState !== "visible" || Date.now() - lastActive.current > 3 * 60_000) return;
      fetch(`/api/books/${bookId}/time`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ seconds: 30, day: day() }) }).catch(() => {});
    }, 30_000);
    const hide = () => { if (document.visibilityState === "hidden") flush(true); };
    const unload = () => flush(true);
    document.addEventListener("visibilitychange", hide);
    window.addEventListener("pagehide", unload);
    return () => { clearInterval(tick); document.removeEventListener("visibilitychange", hide); window.removeEventListener("pagehide", unload); flush(true); };
  }, [bookId, flush]);

  return { save, touch, flush };
}

export function SettingsPanel({ prefs, set, pdf, onClose }: { prefs: Prefs; set: (p: Partial<Prefs>) => void; pdf?: boolean; onClose: () => void }) {
  const seg = <K extends keyof Prefs>(k: K, opts: [Prefs[K], string][]) => (
    <div className="rd-seg">{opts.map(([v, l]) => <button key={String(v)} className={prefs[k] === v ? "on" : ""} onClick={() => set({ [k]: v } as Partial<Prefs>)}>{l}</button>)}</div>
  );
  return (
    <div className="rd-panel">
      <div className="rd-panel-head"><b>Reading settings</b><button className="rd-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button></div>
      <div className="rd-panel-body rd-set">
        <label>Theme</label>
        <div className="rd-seg">
          {(Object.keys(THEME_COLORS) as Theme[]).map(t => (
            <button key={t} className={`rd-swatch ${prefs.theme === t ? "on" : ""}`} style={{ background: THEME_COLORS[t].bg, color: THEME_COLORS[t].fg }} onClick={() => set({ theme: t })}>{t[0].toUpperCase() + t.slice(1)}</button>
          ))}
        </div>
        {pdf ? <>
          <label>Layout</label>
          {seg("pdfMode", [["pages", "One page at a time"], ["scroll", "Scrolling"]])}
          <label>Fit</label>
          {seg("pdfFit", [["width", "Page width"], ["page", "Whole page"]])}
        </> : <>
          <label>Text size · {prefs.fontSize}%</label>
          <div className="rd-seg">
            <button onClick={() => set({ fontSize: Math.max(60, prefs.fontSize - 10) })}>A−</button>
            <button onClick={() => set({ fontSize: 110 })}>Reset</button>
            <button onClick={() => set({ fontSize: Math.min(250, prefs.fontSize + 10) })}>A+</button>
          </div>
          <label>Font</label>
          {seg("font", [["publisher", "Book's own"], ["serif", "Serif"], ["sans", "Sans"], ["mono", "Mono"]])}
          <label>Line spacing</label>
          {seg("lineHeight", [[0, "Book's own"], [1.4, "Tight"], [1.65, "Normal"], [1.9, "Loose"]])}
          <label>Margins</label>
          {seg("margin", [[12, "Narrow"], [28, "Normal"], [56, "Wide"]])}
          <label>Text alignment</label>
          {seg("align", [["publisher", "Book's own"], ["justify", "Justified"], ["left", "Left"]])}
          <label>Layout</label>
          {seg("layout", [["paged", "Pages"], ["two", "Two pages"], ["scroll", "Scrolling"]])}
          <p style={{ fontSize: 12, color: "var(--rd-muted)", marginTop: 6 }}>Two pages side by side when the window is wide enough.</p>
        </>}
        <label>Turning pages</label>
        <p style={{ fontSize: 13, color: "var(--rd-muted)", lineHeight: 1.6 }}>
          Tap or click the left or right side of the page, swipe, use the arrow keys, Space or the mouse wheel. Tap the middle to show or hide the bars.
          Select text to highlight it. Press F for full screen.
        </p>
        <p style={{ fontSize: 12, color: "var(--rd-muted)", marginTop: 18 }}>These follow your account to your other devices.</p>
      </div>
    </div>
  );
}

export function fmtLeft(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes <= 0) return "";
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min left`;
  return `${Math.floor(minutes / 60)} h ${Math.round(minutes % 60)} min left`;
}
