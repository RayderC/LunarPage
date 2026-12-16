"use client";

// The PDF reader: PDF.js draws each page on a canvas as it scrolls into view (the file is fetched in ranges,
// so a big PDF opens without downloading all of it). Position is { page } (0-based).
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import Icon from "@/app/components/Icon";
import { SettingsPanel, usePrefs, useProgress, type Locator } from "./shared";

type PdfDoc = import("pdfjs-dist").PDFDocumentProxy;
interface Outline { title: string; page: number; depth: number }
interface Mark { id: number; kind: string; locator: { page?: number }; text: string; created_at: string }

export default function PdfReader({ book, initial }: { book: { id: number; title: string }; initial: Locator | null }) {
  const [prefs, setPrefs] = usePrefs();
  const { save, touch } = useProgress(book.id);
  const [pdf, setPdf] = useState<PdfDoc | null>(null);
  const [ratio, setRatio] = useState(1.414);
  const [error, setError] = useState("");
  const [page, setPage] = useState(initial?.page ?? 0);
  const [zoom, setZoom] = useState(1);
  const [chrome, setChrome] = useState(true);
  const [panel, setPanel] = useState<null | "nav" | "settings">(null);
  const [outline, setOutline] = useState<Outline[]>([]);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [width, setWidth] = useState(0);
  const [height, setHeight] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const rendered = useRef(new Map<number, { scale: number }>());
  const restored = useRef(false);

  useEffect(() => {
    let cancelled = false;
    let doc: PdfDoc | null = null;
    let task: { destroy: () => Promise<void> } | null = null;
    (async () => {
      try {
        const lib = await import("pdfjs-dist");
        lib.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
        const t = lib.getDocument({ url: `/api/read/${book.id}/file`, withCredentials: true, disableAutoFetch: true, rangeChunkSize: 262144 });
        task = t;
        doc = await t.promise;
        if (cancelled) return;
        const first = await doc.getPage(1);
        const vp = first.getViewport({ scale: 1 });
        setRatio(vp.height / vp.width);
        setPdf(doc);
        const raw = await doc.getOutline().catch(() => null);
        const out: Outline[] = [];
        const walk = async (items: NonNullable<typeof raw>, depth: number) => {
          for (const it of items) {
            try {
              const dest = typeof it.dest === "string" ? await doc!.getDestination(it.dest) : it.dest;
              const ref = dest?.[0];
              const idx = ref && typeof ref === "object" ? await doc!.getPageIndex(ref as never) : typeof ref === "number" ? ref : -1;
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
    const ro = new ResizeObserver(() => { setWidth(el.clientWidth); setHeight(el.clientHeight); });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Page size on screen: fit the width (up to a readable maximum) or the whole page, times the zoom.
  const pageW = Math.round((prefs.pdfFit === "page" ? Math.min(width - 24, (height - 120) / ratio) : Math.min(width - 16, 1100)) * zoom);
  const pageH = Math.round(pageW * ratio);

  const draw = useCallback(async (n: number, canvas: HTMLCanvasElement) => {
    if (!pdf || !pageW) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 3);
    const prev = rendered.current.get(n);
    if (prev && prev.scale === pageW * dpr) return;
    rendered.current.set(n, { scale: pageW * dpr });
    const p = await pdf.getPage(n + 1);
    const vp1 = p.getViewport({ scale: 1 });
    const vp = p.getViewport({ scale: (pageW * dpr) / vp1.width });
    canvas.width = Math.floor(vp.width);
    canvas.height = Math.floor(vp.height);
    await p.render({ canvas, viewport: vp }).promise.catch(() => rendered.current.delete(n));
  }, [pdf, pageW]);

  // Draw pages near the screen; note the page at the middle of the screen as the current one.
  useEffect(() => {
    const el = box.current;
    if (!el || !pdf || !pageW) return;
    rendered.current.clear();
    const io = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) {
        const n = Number((e.target as HTMLElement).dataset.page);
        const c = e.target.querySelector("canvas");
        if (c) draw(n, c);
      }
    }, { root: el, rootMargin: "800px 0px" });
    el.querySelectorAll<HTMLElement>(".pdf-page").forEach(p => io.observe(p));
    return () => io.disconnect();
  }, [pdf, pageW, draw]);

  // Back to where you were, once the pages have their size.
  useEffect(() => {
    if (!pdf || !pageH || restored.current) return;
    restored.current = true;
    const el = box.current!;
    el.scrollTop = Math.max(0, Math.min(pdf.numPages - 1, initial?.page ?? 0)) * (pageH + 10);
  }, [pdf, pageH, initial?.page]);

  const onScroll = () => {
    const el = box.current;
    if (!el || !pdf || !pageH) return;
    touch();
    const n = Math.max(0, Math.min(pdf.numPages - 1, Math.floor((el.scrollTop + el.clientHeight / 2 - 60) / (pageH + 10))));
    if (n !== page) {
      setPage(n);
      save({ page: n }, n >= pdf.numPages - 1 ? 100 : ((n + 1) / pdf.numPages) * 100);
    }
  };

  const goTo = (n: number) => {
    const el = box.current;
    if (!el || !pdf) return;
    el.scrollTop = Math.max(0, Math.min(pdf.numPages - 1, n)) * (pageH + 10);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest?.("input, textarea")) return;
      const el = box.current;
      if (!el) return;
      if (e.key === "ArrowRight" || e.key === "PageDown") { e.preventDefault(); goTo(page + 1); }
      else if (e.key === "ArrowLeft" || e.key === "PageUp") { e.preventDefault(); goTo(page - 1); }
      else if (e.key === "Escape") setPanel(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const here = marks.find(m => m.kind === "bookmark" && m.locator.page === page);
  async function toggleBookmark() {
    if (here) {
      await fetch(`/api/marks/${here.id}`, { method: "DELETE" });
      setMarks(m => m.filter(x => x.id !== here.id));
      return;
    }
    const loc = { page };
    const r = await fetch(`/api/books/${book.id}/marks`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind: "bookmark", locator: loc, text: `Page ${page + 1}` }) });
    if (r.ok) { const { id } = await r.json(); setMarks(m => [...m, { id, kind: "bookmark", locator: loc, text: `Page ${page + 1}`, created_at: new Date().toISOString() }]); }
  }

  const n = pdf?.numPages ?? 0;
  return (
    <div className={`rd ${chrome ? "" : "chrome-off"}`} data-theme={prefs.theme}>
      <div className="rd-stage">
        <div className="pdf-pages" ref={box} onScroll={onScroll} onClick={e => { if ((e.target as HTMLElement).closest(".pdf-page") || e.target === e.currentTarget) setChrome(c => !c); }}>
          {error ? <div className="rd-msg">{error}</div> : !pdf ? <div className="rd-msg">Opening…</div> :
            Array.from({ length: n }, (_, i) => (
              <div key={i} className="pdf-page" data-page={i} style={{ width: pageW, height: pageH, flexShrink: 0 }}>
                <canvas />
                <span>{i + 1}</span>
              </div>
            ))}
        </div>
      </div>

      <div className="rd-bar rd-top">
        <Link href={`/book/${book.id}`} className="rd-btn" aria-label="Back to the book"><Icon name="back" /></Link>
        <div className="rd-title">{book.title}</div>
        <button className="rd-btn" onClick={() => setZoom(z => Math.max(0.5, +(z - 0.15).toFixed(2)))} aria-label="Zoom out"><Icon name="minus" /></button>
        <button className="rd-btn" onClick={() => setZoom(1)} aria-label="Reset zoom" style={{ minWidth: 44 }}>{Math.round(zoom * 100)}%</button>
        <button className="rd-btn" onClick={() => setZoom(z => Math.min(4, +(z + 0.15).toFixed(2)))} aria-label="Zoom in"><Icon name="plus" /></button>
        <button className={`rd-btn ${here ? "on" : ""}`} onClick={toggleBookmark} aria-label="Bookmark this page"><Icon name="bookmark" /></button>
        <button className="rd-btn" onClick={() => setPanel(panel === "nav" ? null : "nav")} aria-label="Contents and bookmarks"><Icon name="toc" /></button>
        <button className="rd-btn" onClick={() => setPanel(panel === "settings" ? null : "settings")} aria-label="Reading settings"><Icon name="type" /></button>
      </div>

      <div className="rd-bar rd-bottom">
        <input className="rd-range" type="range" min={0} max={Math.max(0, n - 1)} value={page} onChange={e => goTo(Number(e.target.value))} aria-label="Page" />
        <div className="rd-row">
          <button className="rd-btn" onClick={() => goTo(page - 1)} disabled={page === 0}>‹ Page</button>
          <span>Page {page + 1} of {n || "…"}{n ? ` · ${Math.round(((page + 1) / n) * 100)}%` : ""}</span>
          <button className="rd-btn" onClick={() => goTo(page + 1)} disabled={page >= n - 1}>Page ›</button>
        </div>
      </div>

      {panel === "settings" && <SettingsPanel prefs={prefs} set={setPrefs} pdf onClose={() => setPanel(null)} />}
      {panel === "nav" && (
        <div className="rd-panel">
          <div className="rd-panel-head"><b>{book.title}</b><button className="rd-btn" onClick={() => setPanel(null)} aria-label="Close"><Icon name="close" /></button></div>
          <div className="rd-panel-body">
            {outline.length > 0 && <>
              <p className="rd-item" style={{ fontWeight: 700 }}>Contents</p>
              {outline.map((o, i) => <button key={i} className="rd-item" style={{ paddingLeft: 10 + o.depth * 16 }} onClick={() => { goTo(o.page); setPanel(null); }}>{o.title}<small>Page {o.page + 1}</small></button>)}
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
