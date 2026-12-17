"use client";

// The PDF reader. PDF.js draws pages on canvases; the file is fetched in ranges, so a big PDF opens without
// downloading all of it. Two layouts, like Kavita's: one page at a time (tap the sides, swipe, arrow keys or
// the wheel to turn) or all pages in a scrolling column. Position is { page } (0-based).
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { SettingsPanel, usePrefs, useProgress, type Locator } from "./shared";

type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;
type RenderTask = import("pdfjs-dist").RenderTask;
interface Outline { title: string; page: number; depth: number }
interface Mark { id: number; kind: string; locator: { page?: number }; text: string; created_at: string }

const GAP = 12;

export default function PdfReader({ book, initial }: { book: { id: number; title: string }; initial: Locator | null }) {
  const [prefs, setPrefs] = usePrefs();
  const { save, touch } = useProgress(book.id);
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [error, setError] = useState("");
  const [page, setPage] = useState(Math.max(0, initial?.page ?? 0));
  const [zoom, setZoom] = useState(1);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<null | "nav" | "settings">(null);
  const [outline, setOutline] = useState<Outline[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [toast, setToast] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const tasks = useRef(new Map<HTMLCanvasElement, RenderTask>());
  const drawn = useRef(new WeakMap<HTMLCanvasElement, string>());
  const restored = useRef(false);
  const swiped = useRef(0);
  const paged = prefs.pdfMode !== "scroll";
  const n = pdf?.numPages ?? 0;

  useEffect(() => {
    let cancelled = false;
    let task: { destroy: () => Promise<void> } | null = null;
    (async () => {
      try {
        const lib = await import("pdfjs-dist");
        lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const t = lib.getDocument({ url: `/api/read/${book.id}/file`, withCredentials: true, disableAutoFetch: true, rangeChunkSize: 262144 });
        task = t;
        const doc = await t.promise;
        if (cancelled) return;
        const first = await doc.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        setRatio(vp.height / vp.width);
        setPage(p => Math.min(p, doc.numPages - 1));
        setPdf(doc);
        const raw = await doc.getOutline().catch(() => null);
        const out: Outline[] = [];
        const walk = async (items: NonNullable<typeof raw>, depth: number) => {
          for (const it of items) {
            try {
              const dest = typeof it.dest === "string" ? await doc.getDestination(it.dest) : it.dest;
              const ref = dest?.[0];
              const idx = ref && typeof ref === "object" ? await doc.getPageIndex(ref as never) : typeof ref === "number" ? ref : -1;
              if (idx >= 0) out.push({ title: it.title, page: idx, depth });
            } catch { /* a broken link in the outline */ }
            if (it.items?.length) await walk(it.items, depth + 1);
          }
        };
        if (raw) await walk(raw, 0);
        if (!cancelled) setOutline(out);
      } catch (e) {
        if (!cancelled) setError(`This PDF couldn't be opened: ${(e as Error).message}`);
      }
    })();
    fetch(`/api/books/${book.id}/marks`).then(r => (r.ok ? r.json() : [])).then(setMarks).catch(() => {});
    return () => { cancelled = true; task?.destroy().catch(() => {}); };
  }, [book.id]);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  // No swipe-to-go-back (or pull-to-refresh) while reading: those gestures turn pages here.
  useEffect(() => {
    const h = document.documentElement, b = document.body;
    const before = [h.style.overscrollBehavior, b.style.overscrollBehavior];
    h.style.overscrollBehavior = b.style.overscrollBehavior = "none";
    return () => { h.style.overscrollBehavior = before[0]; b.style.overscrollBehavior = before[1]; };
  }, []);
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 2000); return () => clearTimeout(t); }, [toast]);

  // Page size on screen: the whole page, or the width (up to a readable maximum), times the zoom.
  const fitW = prefs.pdfFit === "page" ? Math.min(size.w - 24, (size.h - 24) / ratio) : Math.min(size.w - 16, 1100);
  const pageW = Math.max(50, Math.round(fitW * zoom));
  const pageH = Math.round(pageW * ratio);

  /** Draws page i into a canvas, cancelling anything still drawing into it. */
  const draw = useCallback(async (i: number, canvas: HTMLCanvasElement) => {
    if (!pdf || !pageW) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const key = `${i}@${pageW * dpr}`;
    if (drawn.current.get(canvas) === key) return;
    tasks.current.get(canvas)?.cancel();
    drawn.current.set(canvas, key);
    try {
      const p = await pdf.getPage(i + 1);
      if (drawn.current.get(canvas) !== key) return;
      const vp1 = p.getViewport({ scale: 1 });
      const vp = p.getViewport({ scale: (pageW * dpr) / vp1.width });
      // Draw off-screen, then copy, so the old picture stays until the new one is ready.
      const off = document.createElement("canvas");
      off.width = Math.floor(vp.width);
      off.height = Math.floor(vp.height);
      const task = p.render({ canvas: off, viewport: vp });
      tasks.current.set(canvas, task);
      await task.promise;
      if (drawn.current.get(canvas) !== key) return;
      canvas.width = off.width;
      canvas.height = off.height;
      canvas.getContext("2d")!.drawImage(off, 0, 0);
    } catch (e) {
      if ((e as Error)?.name !== "RenderingCancelledException") drawn.current.delete(canvas);
    } finally {
      if (tasks.current.get(canvas)) tasks.current.delete(canvas);
    }
  }, [pdf, pageW]);

  const report = useCallback((i: number) => {
    if (!n) return;
    save({ page: i }, i >= n - 1 ? 100 : ((i + 1) / n) * 100);
  }, [n, save]);

  // ---- one page at a time -------------------------------------------------------------------------------
  const single = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!paged || !pdf || !single.current) return;
    draw(page, single.current);
    box.current?.scrollTo({ top: 0 });
  }, [paged, pdf, page, draw]);

  // ---- scrolling -----------------------------------------------------------------------------------------
  useEffect(() => {
    const el = box.current;
    if (paged || !el || !pdf || !pageW) return;
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) {
        const c = e.target.querySelector("canvas");
        if (c) draw(Number((e.target as HTMLElement).dataset.page), c);
      }
    }, { root: el, rootMargin: "1200px 0px" });
    el.querySelectorAll<HTMLElement>(".pdf-page").forEach(p => io.observe(p));
    return () => io.disconnect();
  }, [paged, pdf, pageW, draw]);

  // Back to the right page when the layout appears or changes.
  useEffect(() => {
    if (!pdf || !pageH || paged) return;
    box.current!.scrollTop = page * (pageH + GAP);
    restored.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pdf, pageH, paged]);

  const onScroll = () => {
    const el = box.current;
    if (!el || !pdf || !pageH || paged) return;
    touch();
    const i = Math.max(0, Math.min(n - 1, Math.floor((el.scrollTop + el.clientHeight / 3) / (pageH + GAP))));
    if (i !== page) { setPage(i); report(i); }
  };

  const goTo = useCallback((i: number) => {
    if (!n) return;
    const p = Math.max(0, Math.min(n - 1, i));
    touch();
    if (!paged) { box.current!.scrollTop = p * (pageH + GAP); return; }
    if (p === page) { if (i >= n) setToast("That's the last page"); return; }
    setPage(p);
    report(p);
  }, [n, paged, pageH, page, report, touch]);
  const next = useCallback(() => { setChrome(false); goTo(page + 1); }, [goTo, page]);
  const prev = useCallback(() => { setChrome(false); goTo(page - 1); }, [goTo, page]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea, select") || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "ArrowRight" || e.key === "PageDown" || (paged && e.key === " " && !e.shiftKey)) { e.preventDefault(); next(); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp" || (paged && e.key === " " && e.shiftKey)) { e.preventDefault(); prev(); }
      else if (e.key === "Home") { e.preventDefault(); goTo(0); }
      else if (e.key === "End") { e.preventDefault(); goTo(n - 1); }
      else if (e.key === "+" || e.key === "=") setZoom(z => Math.min(4, +(z + 0.15).toFixed(2)));
      else if (e.key === "-") setZoom(z => Math.max(0.5, +(z - 0.15).toFixed(2)));
      else if (e.key === "Escape") setPanel(null);
      else if (e.key === "f" || e.key === "F") { if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); else document.documentElement.requestFullscreen?.().catch(() => {}); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, goTo, n, paged]);

  function onClick(e: React.MouseEvent) {
    if (Date.now() - swiped.current < 400) return;
    if (panel) { setPanel(null); return; }
    const r = box.current!.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    if (paged && x < 0.3) prev();
    else if (paged && x > 0.7) next();
    else setChrome(c => !c);
  }
  const t0 = useRef({ x: 0, y: 0, t: 0 });
  const wheelAt = useRef(0);
  function onWheel(e: React.WheelEvent) {
    if (!paged || Date.now() - wheelAt.current < 300) return;
    const el = box.current!;
    const scrollable = el.scrollHeight > el.clientHeight + 2;
    const d = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(d) < 6) return;
    // A page taller than the window scrolls first; at its end the wheel turns the page.
    if (scrollable && d > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 2) return;
    if (scrollable && d < 0 && el.scrollTop > 2) return;
    wheelAt.current = Date.now();
    if (d > 0) next(); else prev();
  }

  const here = marks.find(m => m.kind === "bookmark" && m.locator.page === page);
  async function toggleBookmark() {
    if (here) {
      await fetch(`/api/marks/${here.id}`, { method: "DELETE" });
      setMarks(m => m.filter(x => x.id !== here.id));
      setToast("Bookmark removed");
      return;
    }
    const loc = { page };
    const r = await fetch(`/api/books/${book.id}/marks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "bookmark", locator: loc, text: `Page ${page + 1}` }) });
    if (r.ok) { const { id } = await r.json(); setMarks(m => [...m, { id, kind: "bookmark", locator: loc, text: `Page ${page + 1}`, created_at: new Date().toISOString() }]); setToast("Bookmarked"); }
  }

  return (
    <div className={`rd ${chrome ? "" : "chrome-off"}`} data-theme={prefs.theme}>
      <div className="rd-stage">
        <div className={`pdf-pages ${paged ? "one" : ""}`} ref={box} onScroll={onScroll} onClick={onClick} onWheel={onWheel}
          onTouchStart={e => { t0.current = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() }; }}
          onTouchEnd={e => {
            const dx = e.changedTouches[0].clientX - t0.current.x, dy = e.changedTouches[0].clientY - t0.current.y;
            if (!paged || zoom > 1 || Math.abs(dx) < 45 || Math.abs(dx) < Math.abs(dy) * 1.4 || Date.now() - t0.current.t > 800) return;
            swiped.current = Date.now();
            if (dx < 0) next(); else prev();
          }}>
          {error ? <div className="rd-msg">{error}</div> : !pdf ? <div className="rd-msg">Opening…</div> : paged ? (
            <div className="pdf-page" style={{ width: pageW, height: pageH }}><canvas ref={single} /></div>
          ) : Array.from({ length: n }, (_, i) => (
            <div key={i} className="pdf-page" data-page={i} style={{ width: pageW, height: pageH, flexShrink: 0 }}>
              <canvas />
              <span>{i + 1}</span>
            </div>
          ))}
        </div>
        {paged && pdf && <>
          <button className="rd-side left" onClick={prev} aria-label="Previous page"><Icon name="back" /></button>
          <button className="rd-side right" onClick={next} aria-label="Next page"><Icon name="back" /></button>
        </>}
      </div>

      <div className="rd-bar rd-top">
        <Link href={`/book/${book.id}`} className="rd-btn" aria-label="Back to the book"><Icon name="back" /></Link>
        <div className="rd-title">{book.title}<small>Page {page + 1} of {n || "…"}</small></div>
        <button className="rd-btn rd-hide-sm" onClick={() => setZoom(z => Math.max(0.5, +(z - 0.15).toFixed(2)))} aria-label="Zoom out"><Icon name="minus" /></button>
        <button className="rd-btn rd-hide-sm" onClick={() => setZoom(1)} aria-label="Reset zoom" style={{ minWidth: 44 }}>{Math.round(zoom * 100)}%</button>
        <button className="rd-btn rd-hide-sm" onClick={() => setZoom(z => Math.min(4, +(z + 0.15).toFixed(2)))} aria-label="Zoom in"><Icon name="plus" /></button>
        <button className={`rd-btn ${here ? "on" : ""}`} onClick={toggleBookmark} aria-label="Bookmark this page" title="Bookmark this page"><Icon name="bookmark" /></button>
        <button className="rd-btn" onClick={() => setPanel(panel === "nav" ? null : "nav")} aria-label="Contents and bookmarks" title="Contents"><Icon name="toc" /></button>
        <button className="rd-btn" onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Reading settings" title="Reading settings"><Icon name="type" /></button>
      </div>

      <div className="rd-bar rd-bottom">
        <input className="rd-range" type="range" min={0} max={Math.max(0, n - 1)} value={page} onChange={e => goTo(Number(e.target.value))} aria-label="Page" />
        <div className="rd-row">
          <button className="rd-btn" onClick={prev} disabled={page === 0}>‹ Page</button>
          <span>Page {page + 1} of {n || "…"}{n ? ` · ${Math.round(((page + 1) / n) * 100)}%` : ""}</span>
          <button className="rd-btn" onClick={next} disabled={!n || page >= n - 1}>Page ›</button>
        </div>
      </div>

      {toast && <div className="rd-toast">{toast}</div>}
      {panel === "settings" && <SettingsPanel prefs={prefs} set={setPrefs} pdf onClose={() => setPanel(null)} />}
      {panel === "nav" && (
        <div className="rd-panel">
          <div className="rd-panel-head"><b>{book.title}</b><button className="rd-btn" onClick={() => setPanel(null)} aria-label="Close"><Icon name="close" /></button></div>
          <div className="rd-panel-body">
            <form style={{ display: "flex", gap: 6, padding: "6px 6px 10px" }} onSubmit={e => { e.preventDefault(); const v = Number(new FormData(e.currentTarget).get("p")); if (v) { goTo(v - 1); setPanel(null); } }}>
              <input name="p" className="rd-input" type="number" min={1} max={n} placeholder={`Go to page (1–${n})`} />
              <button className="rd-btn">Go</button>
            </form>
            {outline.length > 0 && <>
              <p className="rd-item" style={{ fontWeight: 700 }}>Contents</p>
              {outline.map((o, i) => <button key={i} className={`rd-item ${o.page <= page && (outline[i + 1]?.page ?? Infinity) > page ? "cur" : ""}`} style={{ paddingLeft: 10 + o.depth * 16 }} onClick={() => { goTo(o.page); setPanel(null); }}>{o.title}<small>Page {o.page + 1}</small></button>)}
            </>}
            <p className="rd-item" style={{ fontWeight: 700 }}>Bookmarks</p>
            {marks.filter(m => m.kind === "bookmark").map(m => (
              <button key={m.id} className="rd-item" onClick={() => { goTo(m.locator.page ?? 0); setPanel(null); }}>{m.text}<small>{m.created_at.slice(0, 10)}</small></button>
            ))}
            {!marks.some(m => m.kind === "bookmark") && <p className="rd-item"><small>None yet. Tap the bookmark at the top to add one.</small></p>}
          </div>
        </div>
      )}
    </div>
  );
}
