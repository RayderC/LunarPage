"use client";

// The EPUB reader. Each part of the book (a chapter file) is shown in a sandboxed frame from
// /api/read/<id>/res/…: no scripts run in it, the app styles it from outside (theme, font, size, margins) and
// lays it out either as pages (CSS columns, one screen wide, turned by scrolling sideways) or as one long
// scrolling page. Positions are kept as { part, frac, off }: off is the character offset of the first text on
// screen, so the place survives a font or window size change; frac is the fallback.
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { HL_COLORS, SettingsPanel, THEME_COLORS, fmtLeft, usePrefs, useProgress, type Locator, type Prefs } from "./shared";

interface TocItem { title: string; href: string; part: number; children: TocItem[] }
interface Manifest { spine: { href: string; linear: boolean }[]; toc: TocItem[]; weights: number[] }
interface Mark { id: number; kind: "bookmark" | "highlight"; locator: { part: number; frac?: number; off?: number; start?: number; end?: number }; text: string; note: string; color: string; created_at: string }
interface Hit { part: number; frac: number; offset: number; snippet: string }
type Pending = { frac?: number; off?: number; end?: boolean; anchor?: string; flash?: [number, number] };

const XHTML = "http://www.w3.org/1999/xhtml";
const TOP = 34, BOTTOM = 38;

const resUrl = (id: number, href: string) => `/api/read/${id}/res/${href.split("/").map(encodeURIComponent).join("/")}`;

function flatToc(items: TocItem[], depth = 0, out: (TocItem & { depth: number })[] = []) {
  for (const t of items) { out.push({ ...t, depth }); flatToc(t.children, depth + 1, out); }
  return out;
}

// ---- text offsets inside a part ------------------------------------------------------------------------
function textNodes(root: Node): Text[] {
  const doc = root.ownerDocument ?? (root as Document);
  const w = doc.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const out: Text[] = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n as Text);
  return out;
}
/** Characters of text before (node, offset) inside root: the same count as Range.toString(). */
function offsetOf(root: Node, node: Node, offset: number): number {
  const doc = root.ownerDocument ?? (root as Document);
  const r = doc.createRange();
  r.setStart(root, 0);
  try { r.setEnd(node, offset); } catch { return 0; }
  return r.toString().length;
}
function locate(root: Node, off: number): { node: Text; offset: number } | null {
  let n = 0;
  const nodes = textNodes(root);
  for (const t of nodes) {
    const len = t.data.length;
    if (n + len >= off && len > 0) return { node: t, offset: Math.max(0, off - n) };
    n += len;
  }
  const last = nodes[nodes.length - 1];
  return last ? { node: last, offset: last.data.length } : null;
}
/** Wraps the text between two offsets in <mark>s (one per text node it crosses). */
function wrapRange(doc: Document, root: Node, start: number, end: number, color: string, id: number) {
  let n = 0;
  const parts: { node: Text; a: number; b: number }[] = [];
  for (const t of textNodes(root)) {
    const len = t.data.length;
    const a = Math.max(start, n), b = Math.min(end, n + len);
    if (b > a && t.parentElement && !/^(script|style)$/i.test(t.parentElement.localName)) parts.push({ node: t, a: a - n, b: b - n });
    n += len;
    if (n >= end) break;
  }
  for (const p of parts) {
    let mid = p.node;
    if (p.a > 0) mid = mid.splitText(p.a);
    if (p.b - p.a < mid.data.length) mid.splitText(p.b - p.a);
    const m = doc.createElementNS(XHTML, "mark") as HTMLElement;
    m.setAttribute("class", "lp-hl");
    m.setAttribute("data-id", String(id));
    m.setAttribute("style", `background:${HL_COLORS[color] ?? HL_COLORS.yellow};color:inherit`);
    mid.parentNode!.insertBefore(m, mid);
    m.appendChild(mid);
  }
}

function styleFor(p: Prefs, w: number, h: number): string {
  const c = THEME_COLORS[p.theme];
  const dark = p.theme === "dark" || p.theme === "black";
  const fonts: Record<string, string> = {
    serif: "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', serif",
    sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
    mono: "'JetBrains Mono', Consolas, 'SFMono-Regular', monospace",
  };
  const m = p.margin;
  const paged = p.layout === "paged";
  return `
    html { font-size: ${p.fontSize}% !important; background: ${c.bg} !important; color: ${c.fg} !important;
      -webkit-text-size-adjust: none; text-size-adjust: none; box-sizing: border-box !important;
      padding: ${TOP}px ${m}px ${BOTTOM}px ${m}px !important; margin: 0 !important;
      ${paged ? `height: ${h}px !important; width: ${w}px !important; column-width: ${w - 2 * m}px !important; column-gap: ${2 * m}px !important; column-fill: auto !important; overflow: hidden !important;` : "overflow-x: hidden !important;"} }
    body { margin: 0 !important; padding: 0 !important; background: transparent !important; color: inherit !important;
      max-width: ${paged ? "none" : "46em"} !important; ${paged ? "" : "margin: 0 auto !important;"} overflow-wrap: break-word; }
    ${dark ? `body *:not(mark):not(img):not(svg):not(image) { color: inherit !important; background-color: transparent !important; border-color: #444 !important; }` : ""}
    a, a * { color: ${c.link} !important; }
    img, svg, video { max-width: 100% !important; ${paged ? `max-height: ${h - TOP - BOTTOM - 8}px !important;` : ""} object-fit: contain; break-inside: avoid; }
    ${p.font !== "publisher" ? `body, body p, body div, body span, body li, body blockquote, body td, body h1, body h2, body h3, body h4, body h5, body h6 { font-family: ${fonts[p.font]} !important; }` : ""}
    ${p.lineHeight ? `body p, body li, body div, body blockquote { line-height: ${p.lineHeight} !important; }` : ""}
    ${p.align === "justify" ? "body p { text-align: justify !important; hyphens: auto; -webkit-hyphens: auto; }" : p.align === "left" ? "body p { text-align: left !important; }" : ""}
    mark.lp-hl { border-radius: 2px; cursor: pointer; }
    mark.lp-flash { background: rgba(34, 211, 238, .45) !important; transition: background 1.5s; }
    ::selection { background: rgba(168, 85, 247, .35); }
  `;
}

export default function EpubReader({ book, initial }: { book: { id: number; title: string; author: string; words: number }; initial: Locator | null }) {
  const [prefs, setPrefs] = usePrefs();
  const { save, touch } = useProgress(book.id);
  const [man, setMan] = useState<Manifest | null>(null);
  const [error, setError] = useState("");
  const [part, setPart] = useState<number>(initial?.part ?? 0);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [frac, setFrac] = useState(0);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<null | "nav" | "settings">(null);
  const [navTab, setNavTab] = useState<"toc" | "bookmarks" | "highlights" | "search">("toc");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [query, setQuery] = useState("");
  const [pop, setPop] = useState<null | { x: number; y: number; start?: number; end?: number; text?: string; markId?: number }>(null);
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(true);

  const frame = useRef<HTMLIFrameElement>(null);
  const stage = useRef<HTMLDivElement>(null);
  const pending = useRef<Pending | null>(initial ? { off: initial.off, frac: initial.frac } : null);
  // Latest values for listeners inside the frame, which are set up once per page load.
  const st = useRef({ part, page, pages, prefs, size, chrome, man, marks });
  st.current = { part, page, pages, prefs, size, chrome, man, marks };

  useEffect(() => {
    fetch(`/api/read/${book.id}/manifest`).then(async r => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "This book couldn't be opened");
      return r.json();
    }).then((m: Manifest) => {
      setMan(m);
      setPart(p => Math.min(Math.max(0, p), m.spine.length - 1));
    }).catch(e => setError(e.message));
    fetch(`/api/books/${book.id}/marks`).then(r => (r.ok ? r.json() : [])).then(setMarks).catch(() => {});
  }, [book.id]);

  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 2200); return () => clearTimeout(t); }, [toast]);

  const doc = () => frame.current?.contentDocument ?? null;
  const scroller = () => doc()?.scrollingElement as HTMLElement | null;
  const total = useMemo(() => (man ? man.weights.reduce((a, b) => a + b, 0) : 1), [man]);
  const percentAt = useCallback((p: number, f: number) => {
    if (!man) return 0;
    const before = man.weights.slice(0, p).reduce((a, b) => a + b, 0);
    return ((before + f * (man.weights[p] ?? 0)) / total) * 100;
  }, [man, total]);

  /** The character offset of the first text on screen. */
  const topOffset = useCallback((): number | undefined => {
    const d = doc();
    if (!d?.body) return undefined;
    const { prefs: p } = st.current;
    const x = p.margin + 4, y = TOP + 6;
    const anyDoc = d as Document & { caretRangeFromPoint?: (x: number, y: number) => Range | null; caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
    let node: Node | null = null, off = 0;
    for (const [dx, dy] of [[0, 0], [20, 10], [60, 30], [120, 60]]) {
      if (anyDoc.caretPositionFromPoint) { const c = anyDoc.caretPositionFromPoint(x + dx, y + dy); if (c) { node = c.offsetNode; off = c.offset; } }
      else if (anyDoc.caretRangeFromPoint) { const r = anyDoc.caretRangeFromPoint(x + dx, y + dy); if (r) { node = r.startContainer; off = r.startOffset; } }
      if (node && d.body.contains(node)) break;
      node = null;
    }
    return node ? offsetOf(d.body, node, off) : undefined;
  }, []);

  /** Records where we are and saves it. */
  const report = useCallback((pg?: number) => {
    const s = scroller();
    const { part: p, pages: n, prefs: pr } = st.current;
    let f = 0;
    if (pr.layout === "paged") f = n > 1 ? (pg ?? st.current.page) / n : 0;
    else if (s) f = s.scrollHeight - s.clientHeight > 0 ? s.scrollTop / (s.scrollHeight - s.clientHeight) : 0;
    setFrac(f);
    const off = topOffset();
    const pct = percentAt(p, f);
    // On the last page of the last part, count it read.
    const atEnd = st.current.man && p === st.current.man.spine.length - 1 && (pr.layout === "paged" ? (pg ?? st.current.page) >= n - 1 : f > 0.98);
    save({ part: p, frac: f, off }, atEnd ? 100 : pct);
  }, [percentAt, save, topOffset]);

  const goPage = useCallback((pg: number) => {
    const s = scroller();
    const { pages: n, size: sz } = st.current;
    if (!s || !sz) return;
    const p = Math.max(0, Math.min(n - 1, pg));
    s.scrollLeft = p * sz.w;
    setPage(p);
    report(p);
  }, [report]);

  /** Lays the part out and goes to the pending position (or keeps the current one). */
  const layout = useCallback((keep?: Pending) => {
    const d = doc();
    const { prefs: p, size: sz } = st.current;
    if (!d?.documentElement || !sz) return;
    let el = d.getElementById("lp-style");
    if (!el) {
      el = d.createElementNS(XHTML, "style");
      el.id = "lp-style";
      (d.head ?? d.documentElement).appendChild(el);
    }
    el.textContent = styleFor(p, sz.w, sz.h);
    const s = scroller()!;
    const target = keep ?? pending.current ?? {};
    pending.current = null;
    if (p.layout === "paged") {
      const n = Math.max(1, Math.round(d.documentElement.scrollWidth / sz.w));
      st.current.pages = n;
      setPages(n);
      let pg = 0;
      if (target.end) pg = n - 1;
      else if (target.anchor || target.off != null) {
        let rect: DOMRect | null = null;
        if (target.anchor) rect = d.getElementById(target.anchor)?.getBoundingClientRect() ?? null;
        else if (d.body) {
          const at = locate(d.body, target.off!);
          if (at) { const r = d.createRange(); r.setStart(at.node, at.offset); r.setEnd(at.node, Math.min(at.node.data.length, at.offset + 1)); rect = r.getBoundingClientRect(); }
        }
        if (rect && (rect.width || rect.height)) pg = Math.floor((rect.left + s.scrollLeft) / sz.w);
        else if (target.frac != null) pg = Math.floor(target.frac * n);
      } else if (target.frac != null) pg = Math.floor(target.frac * n + 0.0001);
      pg = Math.max(0, Math.min(n - 1, pg));
      s.scrollLeft = pg * sz.w;
      st.current.page = pg;
      setPage(pg);
      report(pg);
    } else {
      st.current.pages = 1;
      setPages(1);
      let top = 0;
      if (target.end) top = s.scrollHeight;
      else if (target.anchor || target.off != null) {
        let rect: DOMRect | null = null;
        if (target.anchor) rect = d.getElementById(target.anchor)?.getBoundingClientRect() ?? null;
        else if (d.body) {
          const at = locate(d.body, target.off!);
          if (at) { const r = d.createRange(); r.setStart(at.node, at.offset); rect = r.getBoundingClientRect(); }
        }
        if (rect) top = rect.top + s.scrollTop - TOP;
        else if (target.frac != null) top = target.frac * (s.scrollHeight - s.clientHeight);
      } else if (target.frac != null) top = target.frac * (s.scrollHeight - s.clientHeight);
      s.scrollTop = top;
      setPage(0);
      report();
    }
    if (target.flash && d.body) {
      const [a, b] = target.flash;
      wrapRange(d, d.body, a, b, "yellow", -1);
      d.querySelectorAll('mark[data-id="-1"]').forEach(m => { m.setAttribute("class", "lp-flash"); setTimeout(() => m.setAttribute("class", ""), 1600); });
    }
  }, [report]);

  const paint = useCallback(() => {
    const d = doc();
    if (!d?.body) return;
    for (const m of st.current.marks) {
      if (m.kind === "highlight" && m.locator.part === st.current.part && m.locator.start != null && m.locator.end != null && !d.querySelector(`mark[data-id="${m.id}"]`)) {
        wrapRange(d, d.body, m.locator.start, m.locator.end, m.color, m.id);
      }
    }
  }, []);

  const goPart = useCallback((p: number, to: Pending) => {
    const { man: m, part: cur } = st.current;
    if (!m) return;
    const target = Math.max(0, Math.min(m.spine.length - 1, p));
    if (target === cur && doc()?.body) { layout(to); return; }
    pending.current = to;
    setLoading(true);
    setPart(target);
  }, [layout]);

  const next = useCallback(() => {
    touch();
    const { prefs: p, page: pg, pages: n, part: pt, man: m, size: sz } = st.current;
    const s = scroller();
    if (p.layout === "paged") {
      if (pg < n - 1) return goPage(pg + 1);
    } else if (s && sz && s.scrollTop + s.clientHeight < s.scrollHeight - 4) {
      s.scrollBy({ top: sz.h - TOP - BOTTOM - 24, behavior: "smooth" });
      return;
    }
    if (m && pt < m.spine.length - 1) goPart(pt + 1, { frac: 0 });
    else { setToast("That's the end of the book"); report(); }
  }, [goPage, goPart, report, touch]);

  const prev = useCallback(() => {
    touch();
    const { prefs: p, page: pg, part: pt, size: sz } = st.current;
    const s = scroller();
    if (p.layout === "paged") {
      if (pg > 0) return goPage(pg - 1);
    } else if (s && sz && s.scrollTop > 4) {
      s.scrollBy({ top: -(sz.h - TOP - BOTTOM - 24), behavior: "smooth" });
      return;
    }
    if (pt > 0) goPart(pt - 1, { end: true });
  }, [goPage, goPart, touch]);

  // Re-lay out on size or settings changes, keeping the place.
  useEffect(() => {
    if (!doc()?.body || loading) return;
    const off = topOffset();
    layout(off != null ? { off } : { frac });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size?.w, size?.h, prefs.fontSize, prefs.font, prefs.lineHeight, prefs.margin, prefs.layout, prefs.align, prefs.theme]);

  useEffect(() => { paint(); }, [marks, paint]);

  // Keys on the app's own page (the frame has its own listener, below).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keyNav(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
  function keyNav(e: KeyboardEvent) {
    if ((e.target as HTMLElement)?.closest?.("input, textarea")) return;
    if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && !e.shiftKey)) { e.preventDefault(); next(); }
    else if (e.key === "ArrowLeft" || e.key === "PageUp" || (e.key === " " && e.shiftKey)) { e.preventDefault(); prev(); }
    else if (e.key === "Escape") { setPanel(null); setPop(null); }
  }

  function onLoad() {
    const d = doc();
    if (!d) return;
    setLoading(false);
    layout();
    paint();
    // Pictures and fonts arriving later change the layout: lay out again, keeping the place.
    let t: ReturnType<typeof setTimeout>;
    const again = () => { clearTimeout(t); t = setTimeout(() => { const off = topOffset(); layout(off != null ? { off } : undefined); }, 120); };
    d.querySelectorAll("img").forEach(img => { if (!(img as HTMLImageElement).complete) img.addEventListener("load", again, { once: true }); });
    d.fonts?.ready.then(again).catch(() => {});

    d.addEventListener("keydown", keyNav);
    d.addEventListener("click", e => {
      const target = e.target as Element;
      const mark = target.closest?.("mark.lp-hl");
      const a = target.closest?.("a[href]");
      if (a) {
        e.preventDefault();
        const href = a.getAttribute("href")!;
        if (/^[a-z]+:/i.test(href)) { if (/^https?:/i.test(href)) window.open(href, "_blank", "noopener,noreferrer"); return; }
        const { man: m, part: pt } = st.current;
        if (!m) return;
        const [file, hash] = href.split("#");
        const base = m.spine[pt].href;
        const full = file ? new URL(file, `https://x/${base}`).pathname.slice(1) : base;
        const idx = m.spine.findIndex(s => decodeURIComponent(s.href) === decodeURIComponent(full));
        if (idx >= 0) goPart(idx, hash ? { anchor: decodeURIComponent(hash) } : { frac: 0 });
        return;
      }
      const sel = d.getSelection();
      if (sel && !sel.isCollapsed) return;
      if (mark) {
        const r = mark.getBoundingClientRect();
        setPop({ x: r.left + r.width / 2, y: r.top, markId: Number(mark.getAttribute("data-id")) });
        return;
      }
      if (st.current.chrome && panel) { setPanel(null); return; }
      setPop(null);
      const w = st.current.size?.w ?? 1;
      const x = (e as MouseEvent).clientX / w;
      if (x < 0.28) prev(); else if (x > 0.72) next(); else setChrome(c => !c);
    });
    let tx = 0, ty = 0, tt = 0;
    d.addEventListener("touchstart", e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; tt = Date.now(); }, { passive: true });
    d.addEventListener("touchend", e => {
      const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty;
      if (st.current.prefs.layout === "paged" && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && Date.now() - tt < 800) {
        const sel = d.getSelection();
        if (!sel || sel.isCollapsed) { if (dx < 0) next(); else prev(); }
      }
    }, { passive: true });
    let wheelAt = 0;
    d.addEventListener("wheel", e => {
      if (st.current.prefs.layout !== "paged") { touch(); clearTimeout(t); t = setTimeout(() => report(), 400); return; }
      if (Date.now() - wheelAt < 350) return;
      const dlt = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
      if (Math.abs(dlt) < 8) return;
      wheelAt = Date.now();
      if (dlt > 0) next(); else prev();
    }, { passive: true });
    d.addEventListener("scroll", () => { if (st.current.prefs.layout === "scroll") { touch(); clearTimeout(t); t = setTimeout(() => report(), 400); } });
    const onSelect = () => setTimeout(() => {
      const sel = d.getSelection();
      if (!sel || sel.isCollapsed || !d.body) return;
      const text = sel.toString().trim();
      if (!text || text.length > 4000) return;
      const r = sel.getRangeAt(0);
      const start = offsetOf(d.body, r.startContainer, r.startOffset);
      const end = offsetOf(d.body, r.endContainer, r.endOffset);
      const rect = r.getBoundingClientRect();
      setPop({ x: rect.left + rect.width / 2, y: rect.top, start, end, text });
    }, 10);
    d.addEventListener("mouseup", onSelect);
    d.addEventListener("touchend", onSelect);
  }

  async function addHighlight(color: string) {
    if (!pop || pop.start == null || pop.end == null) return;
    const loc = { part, start: pop.start, end: pop.end, frac };
    const r = await fetch(`/api/books/${book.id}/marks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "highlight", locator: loc, text: pop.text, color }) });
    if (r.ok) {
      const { id } = await r.json();
      setMarks(m => [...m, { id, kind: "highlight", locator: loc, text: pop.text ?? "", note: "", color, created_at: new Date().toISOString() }]);
    }
    doc()?.getSelection()?.removeAllRanges();
    setPop(null);
  }

  async function removeMark(id: number) {
    await fetch(`/api/marks/${id}`, { method: "DELETE" });
    setMarks(m => m.filter(x => x.id !== id));
    const d = doc();
    d?.querySelectorAll(`mark[data-id="${id}"]`).forEach(m => { const p = m.parentNode!; while (m.firstChild) p.insertBefore(m.firstChild, m); p.removeChild(m); p.normalize(); });
    setPop(null);
  }

  const here = marks.find(m => m.kind === "bookmark" && m.locator.part === part && (prefs.layout === "paged" ? Math.floor((m.locator.frac ?? 0) * pages + 0.0001) === page : Math.abs((m.locator.frac ?? 0) - frac) < 0.02));
  async function toggleBookmark() {
    if (here) { removeMark(here.id); setToast("Bookmark removed"); return; }
    const off = topOffset();
    const d = doc();
    let text = "";
    if (d?.body && off != null) text = (d.body.textContent ?? "").slice(off, off + 140).replace(/\s+/g, " ").trim();
    const loc = { part, frac, off };
    const r = await fetch(`/api/books/${book.id}/marks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "bookmark", locator: loc, text }) });
    if (r.ok) { const { id } = await r.json(); setMarks(m => [...m, { id, kind: "bookmark", locator: loc, text, note: "", color: "", created_at: new Date().toISOString() }]); setToast("Bookmarked"); }
  }

  async function search() {
    if (query.trim().length < 2) return;
    setHits(null);
    const r = await fetch(`/api/read/${book.id}/search?q=${encodeURIComponent(query.trim())}`);
    setHits(r.ok ? await r.json() : []);
  }

  const toc = useMemo(() => (man ? flatToc(man.toc) : []), [man]);
  const chapter = useMemo(() => {
    let cur: (TocItem & { depth: number }) | undefined;
    for (const t of toc) if (t.part >= 0 && t.part <= part) cur = !cur || t.part >= cur.part ? t : cur;
    return cur;
  }, [toc, part]);
  const pct = man ? percentAt(part, frac) : 0;
  const left = book.words ? fmtLeft(((100 - pct) / 100) * book.words / 250) : "";

  if (error) return <div className="rd" data-theme={prefs.theme}><div className="rd-msg"><div><p>{error}</p><p style={{ marginTop: 12 }}><Link href={`/book/${book.id}`} className="text-link">Back to the book</Link></p></div></div></div>;

  return (
    <div className={`rd ${chrome ? "" : "chrome-off"}`} data-theme={prefs.theme}>
      <div className="rd-stage" ref={stage}>
        {man && size && (
          <iframe
            ref={frame}
            key={`${part}`}
            src={resUrl(book.id, man.spine[part].href)}
            sandbox="allow-same-origin"
            title={book.title}
            onLoad={onLoad}
            style={{ left: 0, top: 0, width: size.w, height: size.h, opacity: loading ? 0 : 1 }}
          />
        )}
        {(loading || !man) && <div className="rd-msg">Opening…</div>}
        <div className="rd-foot">
          <span>{chapter?.title ?? ""}</span>
          <span>{prefs.layout === "paged" && pages > 1 ? `${pages - page - 1 === 0 ? "Last page" : `${pages - page - 1} page${pages - page - 1 === 1 ? "" : "s"} left`} in chapter · ` : ""}{Math.floor(pct)}%</span>
        </div>
      </div>

      <div className="rd-bar rd-top">
        <Link href={`/book/${book.id}`} className="rd-btn" aria-label="Back to the book"><Icon name="back" /></Link>
        <div className="rd-title">{book.title}</div>
        <button className={`rd-btn ${here ? "on" : ""}`} onClick={toggleBookmark} aria-label="Bookmark this page" title="Bookmark"><Icon name="bookmark" /></button>
        <button className="rd-btn" onClick={() => setPanel(panel === "nav" ? null : "nav")} aria-label="Contents, bookmarks and search" title="Contents"><Icon name="toc" /></button>
        <button className="rd-btn" onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Reading settings" title="Settings"><Icon name="type" /></button>
      </div>

      <div className="rd-bar rd-bottom">
        <input className="rd-range" type="range" min={0} max={1000} value={Math.round(pct * 10)}
          onChange={e => {
            if (!man) return;
            const want = (Number(e.target.value) / 1000) * total;
            let acc = 0;
            for (let i = 0; i < man.weights.length; i++) {
              if (acc + man.weights[i] >= want || i === man.weights.length - 1) { goPart(i, { frac: Math.min(0.999, Math.max(0, (want - acc) / man.weights[i])) }); break; }
              acc += man.weights[i];
            }
          }} aria-label="Position in the book" />
        <div className="rd-row">
          <button className="rd-btn" onClick={() => goPart(part - 1, { frac: 0 })} disabled={part === 0}>‹ Chapter</button>
          <span>{Math.round(pct)}%{left ? ` · ${left}` : ""}</span>
          <button className="rd-btn" onClick={() => goPart(part + 1, { frac: 0 })} disabled={!man || part >= man.spine.length - 1}>Chapter ›</button>
        </div>
      </div>

      {pop && (
        <div className="rd-hl-pop" style={{ left: Math.max(8, Math.min((size?.w ?? 300) - 230, pop.x - 110)), top: Math.max(50, pop.y - 50) }}>
          {pop.markId != null
            ? <button className="rd-btn" onClick={() => removeMark(pop.markId!)}><Icon name="trash" size={14} /> Remove highlight</button>
            : <>
              {Object.entries(HL_COLORS).map(([c, v]) => <button key={c} style={{ background: v }} onClick={() => addHighlight(c)} aria-label={`Highlight ${c}`} />)}
              <button className="rd-btn" onClick={() => { navigator.clipboard?.writeText(pop.text ?? ""); setPop(null); setToast("Copied"); }}>Copy</button>
            </>}
        </div>
      )}
      {toast && <div className="rd-toast">{toast}</div>}

      {panel === "settings" && <SettingsPanel prefs={prefs} set={setPrefs} onClose={() => setPanel(null)} />}
      {panel === "nav" && (
        <div className="rd-panel">
          <div className="rd-panel-head"><b>{book.title}</b><button className="rd-btn" onClick={() => setPanel(null)} aria-label="Close"><Icon name="close" /></button></div>
          <div className="rd-tabs rd-seg">
            {([["toc", "Contents"], ["bookmarks", "Bookmarks"], ["highlights", "Highlights"], ["search", "Search"]] as const).map(([k, l]) => (
              <button key={k} className={navTab === k ? "on" : ""} onClick={() => setNavTab(k)}>{l}</button>
            ))}
          </div>
          <div className="rd-panel-body">
            {navTab === "toc" && (toc.length ? toc.map((t, i) => (
              <button key={i} className={`rd-item ${chapter === t ? "cur" : ""}`} style={{ paddingLeft: 10 + t.depth * 16 }} disabled={t.part < 0}
                onClick={() => { const h = t.href.split("#")[1]; goPart(t.part, h ? { anchor: decodeURIComponent(h) } : { frac: 0 }); setPanel(null); }}>
                {t.title}
              </button>
            )) : <p className="rd-item">This book has no table of contents.</p>)}
            {navTab === "bookmarks" && (() => {
              const list = marks.filter(m => m.kind === "bookmark");
              return list.length ? list.map(m => (
                <div key={m.id} style={{ display: "flex", alignItems: "center" }}>
                  <button className="rd-item" onClick={() => { goPart(m.locator.part, { off: m.locator.off, frac: m.locator.frac }); setPanel(null); }}>
                    {m.text || "Bookmark"}<small>{Math.round(percentAt(m.locator.part, m.locator.frac ?? 0))}% · {m.created_at.slice(0, 10)}</small>
                  </button>
                  <button className="rd-btn" onClick={() => removeMark(m.id)} aria-label="Remove"><Icon name="trash" size={14} /></button>
                </div>
              )) : <p className="rd-item">No bookmarks yet. Tap the bookmark at the top to add one.</p>;
            })()}
            {navTab === "highlights" && (() => {
              const list = marks.filter(m => m.kind === "highlight");
              return list.length ? list.map(m => (
                <div key={m.id} style={{ display: "flex", alignItems: "center" }}>
                  <button className="rd-item" onClick={() => { goPart(m.locator.part, { off: m.locator.start, frac: m.locator.frac }); setPanel(null); }}>
                    <span style={{ background: HL_COLORS[m.color], padding: "0 2px", borderRadius: 2 }}>{m.text}</span>
                    {m.note && <small>{m.note}</small>}
                    <small>{Math.round(percentAt(m.locator.part, m.locator.frac ?? 0))}%</small>
                  </button>
                  <button className="rd-btn" onClick={() => removeMark(m.id)} aria-label="Remove"><Icon name="trash" size={14} /></button>
                </div>
              )) : <p className="rd-item">No highlights yet. Select some text to highlight it.</p>;
            })()}
            {navTab === "search" && <>
              <div style={{ display: "flex", gap: 6, padding: "6px 6px 10px" }}>
                <input className="rd-input" value={query} onChange={e => setQuery(e.target.value)} onKeyDown={e => e.key === "Enter" && search()} placeholder="Search this book" autoFocus />
                <button className="rd-btn" onClick={search} aria-label="Search"><Icon name="search" /></button>
              </div>
              {hits === null && query && <p className="rd-item">Press Enter to search.</p>}
              {hits?.length === 0 && <p className="rd-item">Not found.</p>}
              {hits?.map((h, i) => (
                <button key={i} className="rd-item" onClick={() => { goPart(h.part, { off: h.offset, flash: [h.offset, h.offset + query.trim().length] }); setPanel(null); }}>
                  {h.snippet}<small>{Math.round(percentAt(h.part, h.frac))}%</small>
                </button>
              ))}
            </>}
          </div>
        </div>
      )}
    </div>
  );
}
