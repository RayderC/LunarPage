"use client";

// The EPUB reader, laid out like a dedicated reader app: each part of the book (a chapter file) is fetched already cleaned
// and scoped by the server (/api/read/<id>/part/<n>, see lib/epubPart.ts) and placed straight into this page,
// so taps, keys, swipes, selection and links all work like the rest of the app.
// Pages are CSS columns one screen wide, slid sideways; or one long scrolling column.
// Positions are { part, frac, off }: off is the character offset of the first text on screen, so the place
// survives a font, layout or window size change; frac is the fallback.
import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { HL_COLORS, SettingsPanel, THEME_COLORS, fmtLeft, usePrefs, useProgress, type Locator, type Prefs } from "./shared";

interface TocItem { title: string; href: string; part: number; children: TocItem[] }
interface Manifest { spine: { href: string; linear: boolean }[]; toc: TocItem[]; weights: number[] }
interface PartData { html: string; css: string; fonts: string; href: string; body: { class: string; style: string; lang: string; dir: string } }
interface Mark { id: number; kind: "bookmark" | "highlight"; locator: { part: number; frac?: number; off?: number; start?: number; end?: number }; text: string; note: string; color: string; created_at: string }
interface Hit { part: number; frac: number; offset: number; snippet: string }
type Target = { frac?: number; off?: number; end?: boolean; anchor?: string; flash?: [number, number] };
interface Geo { W: number; H: number; cols: number; colW: number; g: number; m: number; paged: boolean }
type Pop = { x: number; y: number; start?: number; end?: number; text?: string; markId?: number };

const XHTML_LINK = "a[data-lp-href], a[data-lp-ext]";

function flatToc(items: TocItem[], depth = 0, out: (TocItem & { depth: number })[] = []) {
  for (const t of items) { out.push({ ...t, depth }); flatToc(t.children, depth + 1, out); }
  return out;
}

// ---- text offsets inside a part ------------------------------------------------------------------------
function textNodes(root: Node): Text[] {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n as Text);
  return out;
}
/** Characters of text before (node, offset) inside root: the same count as the server's part text. */
function offsetOf(root: Node, node: Node, offset: number): number {
  const r = document.createRange();
  r.setStart(root, 0);
  try { r.setEnd(node, offset); } catch { return 0; }
  return r.toString().length;
}
function locate(root: Node, off: number): { node: Text; offset: number } | null {
  let n = 0;
  const nodes = textNodes(root);
  for (const t of nodes) {
    const len = t.data.length;
    if (n + len > off && len > 0) return { node: t, offset: Math.max(0, off - n) };
    n += len;
  }
  const last = nodes[nodes.length - 1];
  return last ? { node: last, offset: last.data.length } : null;
}
function wrapRange(root: Node, start: number, end: number, color: string, id: number, cls = "lp-hl") {
  let n = 0;
  const parts: { node: Text; a: number; b: number }[] = [];
  for (const t of textNodes(root)) {
    const len = t.data.length;
    const a = Math.max(start, n), b = Math.min(end, n + len);
    if (b > a) parts.push({ node: t, a: a - n, b: b - n });
    n += len;
    if (n >= end) break;
  }
  for (const p of parts) {
    let mid = p.node;
    if (p.a > 0) mid = mid.splitText(p.a);
    if (p.b - p.a < mid.data.length) mid.splitText(p.b - p.a);
    const m = document.createElement("mark");
    m.className = cls;
    m.dataset.id = String(id);
    if (cls === "lp-hl") m.style.background = HL_COLORS[color] ?? HL_COLORS.yellow;
    mid.parentNode!.insertBefore(m, mid);
    m.appendChild(mid);
  }
}
function unwrap(root: ParentNode, sel: string) {
  root.querySelectorAll(sel).forEach(m => { const p = m.parentNode!; while (m.firstChild) p.insertBefore(m.firstChild, m); p.removeChild(m); p.normalize(); });
}
const rectOf = (r: Range) => { const rs = r.getClientRects(); return rs.length ? rs[rs.length - 1] : null; };

/** The server already cleaned the HTML; this second pass (an inert parse) makes sure nothing can run. */
function safeNodes(html: string): DocumentFragment {
  const doc = new DOMParser().parseFromString(`<!doctype html><body>${html}`, "text/html");
  doc.querySelectorAll("script, iframe, object, embed, form, base, meta, link, style, foreignObject").forEach(e => e.remove());
  doc.querySelectorAll("*").forEach(el => {
    for (const a of [...el.attributes]) {
      if (/^on/i.test(a.name) || (/(^|:)(href|src|action)$/i.test(a.name) && /^\s*(javascript|vbscript|data:text\/html)/i.test(a.value))) el.removeAttribute(a.name);
    }
  });
  const frag = document.createDocumentFragment();
  for (const n of [...doc.body.childNodes]) frag.appendChild(document.importNode(n, true));
  return frag;
}

function userCss(p: Prefs, geo: Geo): string {
  const c = THEME_COLORS[p.theme];
  const dark = p.theme === "dark" || p.theme === "black";
  const fonts: Record<string, string> = {
    serif: "Georgia, 'Iowan Old Style', 'Palatino Linotype', 'Times New Roman', serif",
    sans: "-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif",
    mono: "'JetBrains Mono', Consolas, 'SFMono-Regular', monospace",
  };
  return `
    .lp-book { font-size: ${(16 * p.fontSize) / 100}px !important; color: ${c.fg} !important; line-height: 1.5; text-align: start; overflow-wrap: break-word; -webkit-text-size-adjust: none; text-size-adjust: none; }
    .lp-book .lp-body { margin: 0 !important; padding: 0 !important; background: transparent !important; color: inherit !important; max-width: none !important; width: auto !important; height: auto !important; }
    ${dark ? `.lp-book :not(mark):not(img):not(svg):not(image) { color: inherit !important; background-color: transparent !important; border-color: #444 !important; }` : ""}
    .lp-book a[data-lp-href], .lp-book a[data-lp-ext], .lp-book a[data-lp-href] *, .lp-book a[data-lp-ext] * { color: ${c.link} !important; cursor: pointer; }
    .lp-book img, .lp-book svg, .lp-book video { max-width: 100% !important; ${geo.paged ? `max-height: ${geo.H - 8}px !important;` : ""} height: auto; object-fit: contain; break-inside: avoid; }
    .lp-book svg { height: auto; }
    .lp-book table, .lp-book pre { max-width: 100% !important; }
    .lp-book pre { white-space: pre-wrap !important; }
    .lp-book p, .lp-book div, .lp-book li, .lp-book blockquote { orphans: 2; widows: 2; }
    ${p.font !== "publisher" ? `.lp-book, .lp-book :not(code):not(pre):not(kbd) { font-family: ${fonts[p.font]} !important; }` : ""}
    ${p.lineHeight ? `.lp-book p, .lp-book li, .lp-book div, .lp-book blockquote, .lp-book span { line-height: ${p.lineHeight} !important; }` : ""}
    ${p.align === "justify" ? ".lp-book p { text-align: justify !important; hyphens: auto; -webkit-hyphens: auto; }" : p.align === "left" ? ".lp-book p { text-align: left !important; }" : ""}
    .lp-book mark.lp-hl { color: inherit !important; border-radius: 2px; cursor: pointer; }
    .lp-book mark.lp-flash { background: rgba(34, 211, 238, .5) !important; color: inherit !important; }
  `;
}

/** A <style> element of our own in <head>, removed when the reader closes. */
function headStyle(id: string, css: string) {
  let el = document.getElementById(id) as HTMLStyleElement | null;
  if (!el) { el = document.createElement("style"); el.id = id; document.head.appendChild(el); }
  if (el.textContent !== css) el.textContent = css;
}

export default function EpubReader({ book, initial }: { book: { id: number; title: string; author: string; words: number }; initial: Locator | null }) {
  const [prefs, setPrefs] = usePrefs();
  const { save, touch } = useProgress(book.id);
  const [man, setMan] = useState<Manifest | null>(null);
  const [error, setError] = useState("");
  const [part, setPart] = useState<number>(initial?.part ?? 0);
  const [data, setData] = useState<PartData | null>(null);
  const [page, setPage] = useState(0);
  const [pages, setPages] = useState(1);
  const [frac, setFrac] = useState(0);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<null | "nav" | "settings">(null);
  const [navTab, setNavTab] = useState<"toc" | "bookmarks" | "highlights" | "search">("toc");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [query, setQuery] = useState("");
  const [pop, setPop] = useState<Pop | null>(null);
  const [note, setNote] = useState("");
  const [toast, setToast] = useState("");
  const [loading, setLoading] = useState(true);
  const [full, setFull] = useState(false);

  const view = useRef<HTMLDivElement>(null);
  const bookEl = useRef<HTMLDivElement>(null);
  const geo = useRef<Geo | null>(null);
  const cache = useRef(new Map<number, Promise<PartData>>());
  // Where to go once the part is laid out, and the place to keep on re-layout.
  const pending = useRef<Target | null>(initial ? { off: initial.off, frac: initial.frac } : null);
  const anchor = useRef<Target>({ frac: 0 });
  const swiped = useRef(0);
  const st = useRef({ part, page, pages, prefs, man, marks, panel, chrome, loading });
  // Kept current after every render, for handlers and effects (not read while rendering).
  useLayoutEffect(() => { st.current = { part, page, pages, prefs, man, marks, panel, chrome, loading }; });

  const body = () => bookEl.current?.querySelector<HTMLElement>(".lp-body") ?? null;

  // ---- loading -----------------------------------------------------------------------------------------
  useEffect(() => {
    fetch(`/api/read/${book.id}/manifest`).then(async r => {
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "This book couldn't be opened");
      return r.json();
    }).then((m: Manifest) => {
      setMan(m);
      setPart(p => Math.min(Math.max(0, p), m.spine.length - 1));
    }).catch(e => setError(e.message));
    fetch(`/api/books/${book.id}/marks`).then(r => (r.ok ? r.json() : [])).then(setMarks).catch(() => {});
    return () => { document.getElementById("lp-book-css")?.remove(); document.getElementById("lp-fonts")?.remove(); document.getElementById("lp-user-css")?.remove(); };
  }, [book.id]);

  const fetchPart = useCallback((n: number): Promise<PartData> => {
    let p = cache.current.get(n);
    if (!p) {
      p = fetch(`/api/read/${book.id}/part/${n}`).then(async r => {
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).message || "This part couldn't be opened");
        return r.json();
      });
      p.catch(() => cache.current.delete(n));
      cache.current.set(n, p);
    }
    return p;
  }, [book.id]);

  useEffect(() => {
    if (!man) return;
    let gone = false;
    setLoading(true);
    fetchPart(part).then(d => {
      if (gone) return;
      setData(d);
      // The next part is usually wanted soon.
      if (part + 1 < man.spine.length) fetchPart(part + 1).catch(() => {});
    }).catch(e => { if (!gone) setError(e.message); });
    return () => { gone = true; };
  }, [man, part, fetchPart]);

  // ---- layout ------------------------------------------------------------------------------------------
  const measure = useCallback((): Geo | null => {
    const v = view.current;
    if (!v) return null;
    const p = st.current.prefs;
    const W = v.clientWidth, H = v.clientHeight;
    const paged = p.layout !== "scroll";
    const cols = p.layout === "two" && W >= 900 ? 2 : 1;
    let m = Math.max(12, Math.min(p.margin, Math.floor(W / 8)));
    // Lines no longer than about 70 characters: wide windows get wider margins (each page of two, too).
    const maxCol = Math.round(38 * (16 * p.fontSize) / 100);
    if (paged) m = Math.max(m, Math.floor((W - cols * maxCol) / (2 * cols)));
    const g = 2 * m;
    return { W, H, cols, colW: (W - 2 * m - (cols - 1) * g) / cols, g, m, paged };
  }, []);

  /** The character offset of the first text on screen. */
  const firstVisible = useCallback((): number | undefined => {
    const b = body(), gm = geo.current, v = view.current, be = bookEl.current;
    if (!b || !gm || !v || !be) return undefined;
    const nodes = textNodes(b).filter(t => t.data.trim());
    if (!nodes.length) return undefined;
    const bookLeft = be.getBoundingClientRect().left;
    const vTop = v.getBoundingClientRect().top;
    const start = st.current.page * gm.W;
    const r = document.createRange();
    const before = (rect: DOMRect | null) => !rect || (gm.paged ? rect.right - bookLeft <= start + 1 : rect.bottom <= vTop + 1);
    let lo = 0, hi = nodes.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      r.selectNodeContents(nodes[mid]);
      if (before(rectOf(r))) lo = mid + 1; else { found = mid; hi = mid - 1; }
    }
    if (found < 0) return undefined;
    const t = nodes[found];
    let a = 0, z = t.data.length - 1, ch = 0;
    while (a <= z) {
      const mid = (a + z) >> 1;
      r.setStart(t, mid); r.setEnd(t, mid + 1);
      if (before(rectOf(r))) a = mid + 1; else { ch = mid; z = mid - 1; }
    }
    return offsetOf(b, t, ch);
  }, []);

  const percentAt = useCallback((p: number, f: number) => {
    const m = st.current.man;
    if (!m) return 0;
    const total = m.weights.reduce((a, b) => a + b, 0) || 1;
    const before = m.weights.slice(0, p).reduce((a, b) => a + b, 0);
    return ((before + f * (m.weights[p] ?? 0)) / total) * 100;
  }, []);

  /** Notes where we are (for re-layouts) and saves it. */
  const report = useCallback(() => {
    const gm = geo.current, v = view.current;
    if (!gm || !v) return;
    const { part: p, page: pg, pages: n, man: m } = st.current;
    const f = gm.paged ? (n > 1 ? pg / n : 0) : v.scrollHeight - v.clientHeight > 0 ? v.scrollTop / (v.scrollHeight - v.clientHeight) : 0;
    setFrac(f);
    const off = firstVisible();
    anchor.current = off != null ? { off } : { frac: f };
    const atEnd = m && p === m.spine.length - 1 && (gm.paged ? pg >= n - 1 : f > 0.98);
    save({ part: p, frac: f, off }, atEnd ? 100 : percentAt(p, f));
  }, [firstVisible, percentAt, save]);

  const showPage = useCallback((pg: number, animate: boolean) => {
    const be = bookEl.current, gm = geo.current;
    if (!be || !gm) return;
    be.style.transition = animate ? "transform .28s ease" : "none";
    be.style.transform = `translate3d(${-pg * gm.W}px, 0, 0)`;
    st.current.page = pg;
    setPage(pg);
  }, []);

  /** Lays the part out for the current window and settings, then goes to target (or keeps the place). */
  const layout = useCallback((target?: Target) => {
    const be = bookEl.current, v = view.current, b = body();
    const gm = measure();
    if (!be || !v || !b || !gm || !gm.W) return;
    geo.current = gm;
    headStyle("lp-user-css", userCss(st.current.prefs, gm));
    const s = be.style;
    if (gm.paged) {
      Object.assign(s, { position: "absolute", top: "0", left: `${gm.m}px`, width: `${gm.W - 2 * gm.m}px`, height: `${gm.H}px`, maxWidth: "none", margin: "0", padding: "0",
        columnCount: String(gm.cols), columnGap: `${gm.g}px`, columnFill: "auto" });
      v.style.overflow = "hidden";
      v.scrollTop = 0;
    } else {
      Object.assign(s, { position: "relative", top: "", left: "", width: "auto", height: "auto", maxWidth: `min(${gm.W - 2 * gm.m}px, 42em)`, margin: "0 auto", padding: "0 0 48px",
        columnCount: "auto", columnGap: "normal", columnFill: "", transform: "none", transition: "none" });
      v.style.overflow = "hidden auto";
    }
    const to = target ?? pending.current ?? anchor.current;
    pending.current = null;
    // The character the target points at, if any.
    const rectFor = (): DOMRect | null => {
      if (to.anchor) {
        const el = b.querySelector(`[id="${CSS.escape(to.anchor)}"], [name="${CSS.escape(to.anchor)}"]`);
        return el?.getBoundingClientRect() ?? null;
      }
      if (to.off == null) return null;
      const at = locate(b, to.off);
      if (!at) return null;
      const r = document.createRange();
      r.setStart(at.node, at.offset);
      r.setEnd(at.node, Math.min(at.node.data.length, at.offset + 1));
      const rect = r.getBoundingClientRect();
      return rect.width || rect.height ? rect : null;
    };
    if (gm.paged) {
      be.style.transition = "none";
      be.style.transform = "translate3d(0,0,0)";
      const k = Math.max(1, Math.round((be.scrollWidth + gm.g) / (gm.colW + gm.g)));
      const n = Math.max(1, Math.ceil(k / gm.cols));
      st.current.pages = n;
      setPages(n);
      let pg = 0;
      if (to.end) pg = n - 1;
      else {
        const rect = rectFor();
        if (rect) pg = Math.floor(Math.floor((rect.left - be.getBoundingClientRect().left + 1) / (gm.colW + gm.g)) / gm.cols);
        else if (to.frac != null) pg = Math.floor(to.frac * n + 0.0001);
      }
      showPage(Math.max(0, Math.min(n - 1, pg)), false);
    } else {
      st.current.pages = 1;
      setPages(1);
      setPage(0);
      st.current.page = 0;
      let top = 0;
      if (to.end) top = v.scrollHeight;
      else {
        const rect = rectFor();
        if (rect) top = rect.top - v.getBoundingClientRect().top + v.scrollTop - 8;
        else if (to.frac != null) top = to.frac * (v.scrollHeight - v.clientHeight);
      }
      v.scrollTop = top;
    }
    if (to.flash) {
      const [a, z] = to.flash;
      wrapRange(b, a, z, "", -1, "lp-flash");
      setTimeout(() => unwrap(b, "mark.lp-flash"), 1800);
    }
    report();
  }, [measure, report, showPage]);

  const paint = useCallback(() => {
    const b = body();
    if (!b) return;
    for (const m of st.current.marks) {
      if (m.kind === "highlight" && m.locator.part === st.current.part && m.locator.start != null && m.locator.end != null && !b.querySelector(`mark[data-id="${m.id}"]`)) {
        wrapRange(b, m.locator.start, m.locator.end, m.color, m.id);
      }
    }
  }, []);

  // A part arrived: put it on the page.
  useEffect(() => {
    const be = bookEl.current;
    if (!data || !be) return;
    headStyle("lp-book-css", data.css);
    headStyle("lp-fonts", data.fonts);
    const b = document.createElement("div");
    b.className = `lp-body ${data.body.class}`.trim();
    if (data.body.style) b.setAttribute("style", data.body.style);
    if (data.body.lang) b.lang = data.body.lang;
    if (data.body.dir) b.dir = data.body.dir;
    b.appendChild(safeNodes(data.html));
    be.replaceChildren(b);
    paint();
    setLoading(false);
    layout();
    // Pictures and fonts arriving later change the layout: lay out again, keeping the place.
    let t: ReturnType<typeof setTimeout>;
    const again = () => { clearTimeout(t); t = setTimeout(() => layout(anchor.current), 150); };
    b.querySelectorAll("img, image").forEach(img => { if (!(img as HTMLImageElement).complete) img.addEventListener("load", again, { once: true }); });
    document.fonts?.ready.then(again).catch(() => {});
    return () => clearTimeout(t);
  }, [data, layout, paint]);

  // Window size and settings changes keep the place.
  useEffect(() => {
    const v = view.current;
    if (!v) return;
    let t: ReturnType<typeof setTimeout>;
    let w = v.clientWidth, h = v.clientHeight;
    const ro = new ResizeObserver(() => {
      if (v.clientWidth === w && v.clientHeight === h) return;
      w = v.clientWidth; h = v.clientHeight;
      clearTimeout(t);
      t = setTimeout(() => { if (body()) layout(anchor.current); }, 120);
    });
    ro.observe(v);
    return () => { ro.disconnect(); clearTimeout(t); };
  }, [layout]);
  useEffect(() => {
    if (body() && !st.current.loading) layout(anchor.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prefs.fontSize, prefs.font, prefs.lineHeight, prefs.margin, prefs.layout, prefs.align, prefs.theme]);

  useEffect(() => { paint(); }, [marks, paint]);
  // No swipe-to-go-back (or pull-to-refresh) while reading: those gestures turn pages here.
  useEffect(() => {
    const h = document.documentElement, b = document.body;
    const before = [h.style.overscrollBehavior, b.style.overscrollBehavior];
    h.style.overscrollBehavior = b.style.overscrollBehavior = "none";
    return () => { h.style.overscrollBehavior = before[0]; b.style.overscrollBehavior = before[1]; };
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 2200); return () => clearTimeout(t); }, [toast]);

  // ---- moving around -------------------------------------------------------------------------------------
  const goPart = useCallback((p: number, to: Target) => {
    const m = st.current.man;
    if (!m) return;
    const target = Math.max(0, Math.min(m.spine.length - 1, p));
    setPop(null);
    if (target === st.current.part && body()) { layout(to); return; }
    pending.current = to;
    setPart(target);
  }, [layout]);

  const next = useCallback(() => {
    touch();
    setPop(null);
    setChrome(false);
    const { page: pg, pages: n, part: pt, man: m, loading: l } = st.current;
    const gm = geo.current, v = view.current;
    if (l || !gm) return;
    if (gm.paged) {
      if (pg < n - 1) { showPage(pg + 1, true); report(); return; }
    } else if (v && v.scrollTop + v.clientHeight < v.scrollHeight - 4) {
      v.scrollBy({ top: v.clientHeight - 60, behavior: "smooth" });
      return;
    }
    if (m && pt < m.spine.length - 1) goPart(pt + 1, { frac: 0 });
    else setToast("That's the end of the book");
  }, [goPart, report, showPage, touch]);

  const prev = useCallback(() => {
    touch();
    setPop(null);
    setChrome(false);
    const { page: pg, part: pt, loading: l } = st.current;
    const gm = geo.current, v = view.current;
    if (l || !gm) return;
    if (gm.paged) {
      if (pg > 0) { showPage(pg - 1, true); report(); return; }
    } else if (v && v.scrollTop > 4) {
      v.scrollBy({ top: -(v.clientHeight - 60), behavior: "smooth" });
      return;
    }
    if (pt > 0) goPart(pt - 1, { end: true });
    else setToast("That's the start of the book");
  }, [goPart, report, showPage, touch]);

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }, []);
  useEffect(() => {
    const on = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", on);
    return () => document.removeEventListener("fullscreenchange", on);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select")) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && !e.shiftKey)) { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp" || (e.key === " " && e.shiftKey)) { e.preventDefault(); prev(); }
      else if (e.key === "Escape") { setPanel(null); setPop(null); }
      else if (e.key === "f" || e.key === "F") toggleFull();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, toggleFull]);

  // Selecting text offers highlight colours.
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const onSel = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const sel = document.getSelection(), b = body();
        if (!sel || sel.isCollapsed || !b || !sel.rangeCount) { setPop(p => (p && p.markId == null ? null : p)); return; }
        const r = sel.getRangeAt(0);
        if (!b.contains(r.commonAncestorContainer)) return;
        const text = sel.toString().trim();
        if (!text || text.length > 4000) return;
        const rect = r.getBoundingClientRect();
        setPop({ x: rect.left + rect.width / 2, y: rect.top, start: offsetOf(b, r.startContainer, r.startOffset), end: offsetOf(b, r.endContainer, r.endOffset), text });
      }, 250);
    };
    document.addEventListener("selectionchange", onSel);
    return () => { document.removeEventListener("selectionchange", onSel); clearTimeout(t); };
  }, []);

  function onClick(e: React.MouseEvent) {
    if (Date.now() - swiped.current < 400) return;
    const sel = document.getSelection();
    if (sel && !sel.isCollapsed && sel.toString().trim()) return;
    const t = e.target as Element;
    const a = t.closest?.(XHTML_LINK) as HTMLElement | null;
    if (a) {
      e.preventDefault();
      const ext = a.dataset.lpExt;
      if (ext) { window.open(ext, "_blank", "noopener,noreferrer"); return; }
      const [file, hash] = (a.dataset.lpHref ?? "").split("#");
      const m = st.current.man;
      const idx = m ? m.spine.findIndex(s => s.href === file || decodeURIComponent(s.href) === decodeURIComponent(file)) : -1;
      if (idx >= 0) goPart(idx, hash ? { anchor: decodeURIComponent(hash) } : { frac: 0 });
      return;
    }
    const mark = t.closest?.("mark.lp-hl") as HTMLElement | null;
    if (mark) {
      const r = mark.getBoundingClientRect();
      const id = Number(mark.dataset.id);
      setNote(st.current.marks.find(x => x.id === id)?.note ?? "");
      setPop({ x: r.left + r.width / 2, y: r.top, markId: id });
      return;
    }
    if (st.current.panel) { setPanel(null); return; }
    if (pop) { setPop(null); return; }
    const v = view.current!.getBoundingClientRect();
    const x = (e.clientX - v.left) / v.width;
    if (st.current.prefs.layout !== "scroll" && x < 0.3) prev();
    else if (st.current.prefs.layout !== "scroll" && x > 0.7) next();
    else setChrome(c => !c);
  }

  const touchAt = useRef({ x: 0, y: 0, t: 0 });
  function onTouchStart(e: React.TouchEvent) { touchAt.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }; }
  function onTouchEnd(e: React.TouchEvent) {
    const dx = e.changedTouches[0].clientX - touchAt.current.x, dy = e.changedTouches[0].clientY - touchAt.current.y;
    if (st.current.prefs.layout === "scroll" || Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.4 || Date.now() - touchAt.current.t > 800) return;
    const sel = document.getSelection();
    if (sel && !sel.isCollapsed) return;
    swiped.current = Date.now();
    if (dx < 0) next(); else prev();
  }
  const wheelAt = useRef(0);
  function onWheel(e: React.WheelEvent) {
    if (st.current.prefs.layout === "scroll") return;
    const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(d) < 6 || Date.now() - wheelAt.current < 320) return;
    wheelAt.current = Date.now();
    if (d > 0) next(); else prev();
  }
  const scrollT = useRef<ReturnType<typeof setTimeout>>(undefined);
  function onScroll() {
    if (st.current.prefs.layout !== "scroll") return;
    touch();
    clearTimeout(scrollT.current);
    scrollT.current = setTimeout(() => report(), 350);
  }

  // ---- highlights and bookmarks --------------------------------------------------------------------------
  async function addHighlight(color: string) {
    if (!pop || pop.start == null || pop.end == null) return;
    const loc = { part, start: pop.start, end: pop.end, frac };
    const r = await fetch(`/api/books/${book.id}/marks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "highlight", locator: loc, text: pop.text, color }) });
    if (r.ok) {
      const { id } = await r.json();
      setMarks(m => [...m, { id, kind: "highlight", locator: loc, text: pop.text ?? "", note: "", color, created_at: new Date().toISOString() }]);
    } else setToast("Couldn't save the highlight");
    document.getSelection()?.removeAllRanges();
    setPop(null);
  }
  async function recolor(id: number, color: string) {
    await fetch(`/api/marks/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ color }) });
    setMarks(m => m.map(x => (x.id === id ? { ...x, color } : x)));
    body()?.querySelectorAll<HTMLElement>(`mark[data-id="${id}"]`).forEach(el => { el.style.background = HL_COLORS[color]; });
  }
  async function saveNote(id: number) {
    await fetch(`/api/marks/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ note }) });
    setMarks(m => m.map(x => (x.id === id ? { ...x, note } : x)));
    setPop(null);
    setToast("Note saved");
  }
  async function removeMark(id: number) {
    await fetch(`/api/marks/${id}`, { method: "DELETE" });
    setMarks(m => m.filter(x => x.id !== id));
    const b = body();
    if (b) unwrap(b, `mark[data-id="${id}"]`);
    setPop(null);
  }

  const here = marks.find(m => m.kind === "bookmark" && m.locator.part === part && (prefs.layout !== "scroll" ? Math.floor((m.locator.frac ?? 0) * pages + 0.0001) === page : Math.abs((m.locator.frac ?? 0) - frac) < 0.02));
  async function toggleBookmark() {
    if (here) { removeMark(here.id); setToast("Bookmark removed"); return; }
    const off = firstVisible();
    const b = body();
    const text = b && off != null ? (b.textContent ?? "").slice(off, off + 140).replace(/\s+/g, " ").trim() : "";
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

  // ---- what to show --------------------------------------------------------------------------------------
  const toc = useMemo(() => (man ? flatToc(man.toc) : []), [man]);
  const chapter = useMemo(() => {
    let cur: (TocItem & { depth: number }) | undefined;
    for (const t of toc) if (t.part >= 0 && t.part <= part && (!cur || t.part >= cur.part)) cur = t;
    return cur;
  }, [toc, part]);
  const total = useMemo(() => (man ? man.weights.reduce((a, b) => a + b, 0) || 1 : 1), [man]);
  const pctOf = (p: number, f: number) => (man ? ((man.weights.slice(0, p).reduce((a, b) => a + b, 0) + f * (man.weights[p] ?? 0)) / total) * 100 : 0);
  const pct = pctOf(part, frac);
  const bookmarks = marks.filter(m => m.kind === "bookmark");
  const highlights = marks.filter(m => m.kind === "highlight");
  const left = book.words ? fmtLeft(((100 - pct) / 100) * book.words / 250) : "";
  const paged = prefs.layout !== "scroll";
  const pageLabel = paged && pages > 1 ? `${page + 1} of ${pages}` : "";

  if (error) return <div className="rd" data-theme={prefs.theme}><div className="rd-msg"><div><p>{error}</p><p style={{ marginTop: 12 }}><Link href={`/book/${book.id}`} className="text-link">Back to the book</Link></p></div></div></div>;

  return (
    <div className={`rd ${chrome ? "" : "chrome-off"}`} data-theme={prefs.theme}>
      <div className="rd-stage">
        <div className="rd-head-line">{chapter?.title ?? book.title}</div>
        <div className={`rd-view ${paged ? "paged" : "scroll"}`} ref={view} onClick={onClick} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd} onWheel={onWheel} onScroll={onScroll}
          style={{ opacity: loading ? 0 : 1 }}>
          <div className="lp-book" ref={bookEl} />
        </div>
        {paged && <>
          <button className="rd-side left" onClick={prev} aria-label="Previous page"><Icon name="back" /></button>
          <button className="rd-side right" onClick={next} aria-label="Next page"><Icon name="back" /></button>
        </>}
        {loading && <div className="rd-msg">Opening…</div>}
        <div className="rd-foot">
          <span>{pageLabel ? `Page ${pageLabel}` : ""}</span>
          <span>{Math.floor(pct)}%</span>
        </div>
      </div>

      <div className="rd-bar rd-top">
        <Link href={`/book/${book.id}`} className="rd-btn" aria-label="Back to the book"><Icon name="back" /></Link>
        <div className="rd-title">{book.title}<small>{chapter?.title ?? ""}</small></div>
        <button className={`rd-btn ${here ? "on" : ""}`} onClick={toggleBookmark} aria-label="Bookmark this page" title="Bookmark this page"><Icon name="bookmark" /></button>
        <button className="rd-btn" onClick={() => setPanel(panel === "nav" ? null : "nav")} aria-label="Contents, bookmarks, highlights and search" title="Contents"><Icon name="toc" /></button>
        <button className="rd-btn" onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Reading settings" title="Reading settings"><Icon name="type" /></button>
        <button className="rd-btn rd-hide-sm" onClick={toggleFull} aria-label={full ? "Leave full screen" : "Full screen"} title="Full screen (F)">{full ? "⤡" : "⤢"}</button>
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
          {paged && <button className="rd-btn" onClick={prev} aria-label="Previous page">‹</button>}
          <span>{pageLabel ? `Page ${pageLabel} · ` : ""}{Math.round(pct)}%{left ? ` · ${left}` : ""}</span>
          {paged && <button className="rd-btn" onClick={next} aria-label="Next page">›</button>}
          <button className="rd-btn" onClick={() => goPart(part + 1, { frac: 0 })} disabled={!man || part >= man.spine.length - 1}>Chapter ›</button>
        </div>
      </div>

      {pop && (
        <div className="rd-hl-pop" style={{ left: Math.max(8, Math.min(window.innerWidth - 268, pop.x - 130)), top: pop.y > 140 ? pop.y - (pop.markId != null ? 130 : 54) : pop.y + 28 }}
          onClick={e => e.stopPropagation()}>
          {pop.markId != null ? (
            <div className="rd-hl-edit">
              <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
                {Object.entries(HL_COLORS).map(([c, v]) => <button key={c} className="rd-dot" style={{ background: v }} onClick={() => recolor(pop.markId!, c)} aria-label={`Make it ${c}`} />)}
                <button className="rd-btn" onClick={() => removeMark(pop.markId!)} aria-label="Remove highlight"><Icon name="trash" size={14} /></button>
              </div>
              <textarea className="rd-input" rows={2} value={note} onChange={e => setNote(e.target.value)} placeholder="Add a note" />
              <button className="rd-btn" onClick={() => saveNote(pop.markId!)}>Save note</button>
            </div>
          ) : <>
            {Object.entries(HL_COLORS).map(([c, v]) => <button key={c} className="rd-dot" style={{ background: v }} onClick={() => addHighlight(c)} aria-label={`Highlight ${c}`} />)}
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
            )) : man?.spine.map((s, i) => (
              <button key={i} className={`rd-item ${i === part ? "cur" : ""}`} onClick={() => { goPart(i, { frac: 0 }); setPanel(null); }}>Part {i + 1}</button>
            )))}
            {navTab === "bookmarks" && (bookmarks.length ? bookmarks.map(m => (
                <div key={m.id} style={{ display: "flex", alignItems: "center" }}>
                  <button className="rd-item" onClick={() => { goPart(m.locator.part, { off: m.locator.off, frac: m.locator.frac }); setPanel(null); }}>
                    {m.text || "Bookmark"}<small>{Math.round(pctOf(m.locator.part, m.locator.frac ?? 0))}% · {m.created_at.slice(0, 10)}</small>
                  </button>
                  <button className="rd-btn" onClick={() => removeMark(m.id)} aria-label="Remove"><Icon name="trash" size={14} /></button>
                </div>
              )) : <p className="rd-item">No bookmarks yet. Tap the bookmark at the top to add one.</p>)}
            {navTab === "highlights" && (highlights.length ? highlights.map(m => (
                <div key={m.id} style={{ display: "flex", alignItems: "center" }}>
                  <button className="rd-item" onClick={() => { goPart(m.locator.part, { off: m.locator.start, frac: m.locator.frac }); setPanel(null); }}>
                    <span style={{ background: HL_COLORS[m.color], padding: "0 2px", borderRadius: 2 }}>{m.text}</span>
                    {m.note && <small>✎ {m.note}</small>}
                    <small>{Math.round(pctOf(m.locator.part, m.locator.frac ?? 0))}%</small>
                  </button>
                  <button className="rd-btn" onClick={() => removeMark(m.id)} aria-label="Remove"><Icon name="trash" size={14} /></button>
                </div>
              )) : <p className="rd-item">No highlights yet. Select some text to highlight it.</p>)}
            {navTab === "search" && <>
              <form style={{ display: "flex", gap: 6, padding: "6px 6px 10px" }} onSubmit={e => { e.preventDefault(); search(); }}>
                <input className="rd-input" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search this book" autoFocus />
                <button className="rd-btn" aria-label="Search"><Icon name="search" /></button>
              </form>
              {hits?.length === 0 && <p className="rd-item">Not found.</p>}
              {hits?.map((h, i) => (
                <button key={i} className="rd-item" onClick={() => { goPart(h.part, { off: h.offset, flash: [h.offset, h.offset + query.trim().length] }); setPanel(null); }}>
                  {h.snippet}<small>{Math.round(pctOf(h.part, h.frac))}%</small>
                </button>
              ))}
            </>}
          </div>
        </div>
      )}
    </div>
  );
}
