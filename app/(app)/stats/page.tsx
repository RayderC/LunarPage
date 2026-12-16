"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { Cover } from "@/app/components/BookCard";
import { fmtTime } from "@/app/components/format";

interface Stats {
  year: string; years: string[];
  totals: { seconds: number; allSeconds: number; finished: number; allFinished: number; reading: number; days: number; words: number; highlights: number; currentStreak: number; longestStreak: number };
  months: { month: number; seconds: number; books: number }[];
  days: { day: string; seconds: number }[];
  finished: { id: number; title: string; author: string; has_cover: number; cover_at: number; finished_at: string; stars: number | null }[];
  topAuthors: { author: string; seconds: number; books: number }[];
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const hours = (s: number) => (s / 3600 >= 10 ? Math.round(s / 3600) : +(s / 3600).toFixed(1));

/** Your reading: time, books finished, streaks, a year of days, favourite authors. */
export default function StatsPage() {
  const [year, setYear] = useState(String(new Date().getFullYear()));
  const [s, setS] = useState<Stats | null>(null);
  useEffect(() => { fetch(`/api/stats?year=${year}`).then(r => r.json()).then(setS).catch(() => {}); }, [year]);
  if (!s) return <div className="loading">Loading…</div>;

  const t = s.totals;
  const maxMonth = Math.max(1, ...s.months.map(m => m.seconds));
  // The last 53 weeks, oldest first, starting on a Sunday.
  const byDay = new Map(s.days.map(d => [d.day, d.seconds]));
  const start = new Date(); start.setDate(start.getDate() - 364 - start.getDay());
  const cells = Array.from({ length: 371 }, (_, i) => {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    const secs = byDay.get(key) ?? 0;
    return { key, secs, future: d > new Date(), level: secs < 60 ? 0 : secs < 900 ? 1 : secs < 1800 ? 2 : secs < 3600 ? 3 : 4 };
  });

  return (
    <div className="page page-wide">
      <div className="dash-header">
        <div><h1 className="dash-title">Reading stats</h1><p className="dash-subtitle">{fmtTime(t.allSeconds || 60)} read in all · {t.allFinished} book{t.allFinished === 1 ? "" : "s"} finished</p></div>
        <select className="form-select" value={year} onChange={e => setYear(e.target.value)} style={{ width: "auto" }} aria-label="Year">
          {s.years.map(y => <option key={y}>{y}</option>)}
        </select>
      </div>

      <div className="stat-grid">
        <div className="stat-card"><div className="stat-value">{t.finished}</div><div className="stat-label">Books finished in {s.year}</div></div>
        <div className="stat-card"><div className="stat-value">{hours(t.seconds)}</div><div className="stat-label">Hours read</div></div>
        <div className="stat-card"><div className="stat-value">{t.days}</div><div className="stat-label">Days you read</div></div>
        <div className="stat-card"><div className="stat-value">{t.currentStreak}</div><div className="stat-label">Day streak (best {t.longestStreak})</div></div>
        <div className="stat-card"><div className="stat-value">{t.words >= 1e6 ? `${(t.words / 1e6).toFixed(1)}M` : t.words >= 1000 ? `${Math.round(t.words / 1000)}k` : t.words}</div><div className="stat-label">Words read (about)</div></div>
        <div className="stat-card"><div className="stat-value">{t.reading}</div><div className="stat-label">Books on the go</div></div>
      </div>

      <section className="card" style={{ marginBottom: 24 }}>
        <h2 className="section-title">Hours each month</h2>
        <div className="bars">
          {s.months.map(m => (
            <div key={m.month} className="col" title={`${MONTHS[m.month - 1]}: ${fmtTime(m.seconds || 0)}, ${m.books} finished`}>
              {m.seconds > 0 && <em>{hours(m.seconds)}</em>}
              <i style={{ height: `${(m.seconds / maxMonth) * 100}%` }} />
              <span>{MONTHS[m.month - 1]}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="card" style={{ marginBottom: 24 }}>
        <h2 className="section-title">The last year</h2>
        <div className="heat" aria-label="Reading each day over the last year">
          {cells.map(c => <i key={c.key} className={c.future ? "" : `l${c.level}`} style={c.future ? { opacity: 0 } : undefined} title={`${c.key}: ${c.secs ? fmtTime(c.secs) : "no reading"}`} />)}
        </div>
        <p className="settings-hint">Darker is more time. Counts while the reader is open and you&apos;re turning pages.</p>
      </section>

      {s.topAuthors.length > 0 && (
        <section className="card" style={{ marginBottom: 24 }}>
          <h2 className="section-title">Who you read most</h2>
          {s.topAuthors.map(a => (
            <div key={a.author} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderTop: "1px solid var(--border)" }}>
              <Link href={`/library?author=${encodeURIComponent(a.author)}`} className="text-link">{a.author}</Link>
              <span className="settings-hint">{fmtTime(a.seconds)} · {a.books} book{a.books === 1 ? "" : "s"}</span>
            </div>
          ))}
        </section>
      )}

      <section>
        <h2 className="shelf-section-title" style={{ marginBottom: 12 }}>Finished in {s.year}</h2>
        {s.finished.length ? (
          <div className="book-grid">
            {s.finished.map(b => (
              <Link key={b.id} href={`/book/${b.id}`} className="book-card">
                <Cover book={b} />
                <div><div className="book-card-title">{b.title}</div><div className="book-card-sub">{b.stars ? "★".repeat(b.stars) + " · " : ""}{b.finished_at.slice(5, 10)}</div></div>
              </Link>
            ))}
          </div>
        ) : <p className="settings-hint">Nothing finished yet this year.</p>}
      </section>
    </div>
  );
}
