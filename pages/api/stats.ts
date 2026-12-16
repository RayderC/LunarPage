// This person's reading stats.  GET ?year=YYYY (default this year)
import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../lib/db";
import { requireUser, one } from "../../lib/opsApi";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "GET") return res.status(405).end();
  const s = await requireUser(req, res);
  if (!s) return;
  const uid = s.user!.id;
  const year = /^\d{4}$/.test(one(req.query.year)) ? one(req.query.year) : String(new Date().getFullYear());
  const n = (sql: string, ...p: unknown[]) => ((db.prepare(sql).get(...p) as { n: number | null }).n ?? 0);

  const days = db.prepare("SELECT day, SUM(seconds) AS seconds FROM reading_time WHERE user_id = ? GROUP BY day ORDER BY day").all(uid) as { day: string; seconds: number }[];
  // Streaks: days in a row with at least 2 minutes of reading.
  const read = new Set(days.filter((d) => d.seconds >= 120).map((d) => d.day));
  const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let current = 0;
  const cur = new Date();
  if (!read.has(iso(cur))) cur.setDate(cur.getDate() - 1); // today isn't over yet
  while (read.has(iso(cur))) { current++; cur.setDate(cur.getDate() - 1); }
  let longest = 0, run = 0, prev = "";
  for (const d of [...read].sort()) {
    const p = new Date(d + "T12:00:00"); p.setDate(p.getDate() - 1);
    run = prev === iso(p) ? run + 1 : 1; longest = Math.max(longest, run); prev = d;
  }

  const months = db.prepare(`
    SELECT strftime('%m', day) AS m, SUM(seconds) AS seconds FROM reading_time WHERE user_id = ? AND day LIKE ? GROUP BY m
  `).all(uid, `${year}-%`) as { m: string; seconds: number }[];
  const finishedMonths = db.prepare(`
    SELECT strftime('%m', finished_at) AS m, COUNT(*) AS books FROM progress WHERE user_id = ? AND completed = 1 AND finished_at LIKE ? GROUP BY m
  `).all(uid, `${year}-%`) as { m: string; books: number }[];
  const finished = db.prepare(`
    SELECT b.id, b.title, b.author, b.cover != '' AS has_cover, b.cover_at, p.finished_at, r.stars
    FROM progress p JOIN books b ON b.id = p.book_id LEFT JOIN ratings r ON r.user_id = p.user_id AND r.book_id = b.id
    WHERE p.user_id = ? AND p.completed = 1 AND p.finished_at LIKE ? ORDER BY p.finished_at DESC
  `).all(uid, `${year}-%`);
  const topAuthors = db.prepare(`
    SELECT b.author, SUM(t.seconds) AS seconds, COUNT(DISTINCT b.id) AS books FROM reading_time t JOIN books b ON b.id = t.book_id
    WHERE t.user_id = ? AND t.day LIKE ? AND b.author != '' GROUP BY lp_author_key(b.author) ORDER BY seconds DESC LIMIT 5
  `).all(uid, `${year}-%`);
  const words = n(`SELECT SUM(b.words * p.percent / 100.0) n FROM progress p JOIN books b ON b.id = p.book_id WHERE p.user_id = ? AND p.updated_at LIKE ?`, uid, `${year}-%`);
  const years = (db.prepare("SELECT DISTINCT substr(day, 1, 4) y FROM reading_time WHERE user_id = ? ORDER BY y DESC").all(uid) as { y: string }[]).map((r) => r.y);

  res.json({
    year, years: years.includes(year) ? years : [year, ...years],
    totals: {
      seconds: n("SELECT SUM(seconds) n FROM reading_time WHERE user_id = ? AND day LIKE ?", uid, `${year}-%`),
      allSeconds: n("SELECT SUM(seconds) n FROM reading_time WHERE user_id = ?", uid),
      finished: finished.length,
      allFinished: n("SELECT COUNT(*) n FROM progress WHERE user_id = ? AND completed = 1", uid),
      reading: n("SELECT COUNT(*) n FROM progress WHERE user_id = ? AND completed = 0 AND percent > 0", uid),
      days: days.filter((d) => d.day.startsWith(year) && d.seconds >= 120).length,
      words: Math.round(words),
      highlights: n("SELECT COUNT(*) n FROM marks WHERE user_id = ? AND kind = 'highlight'", uid),
      currentStreak: current, longestStreak: longest,
    },
    months: Array.from({ length: 12 }, (_, i) => {
      const m = String(i + 1).padStart(2, "0");
      return { month: i + 1, seconds: months.find((x) => x.m === m)?.seconds ?? 0, books: finishedMonths.find((x) => x.m === m)?.books ?? 0 };
    }),
    days: days.filter((d) => d.day >= iso(new Date(Date.now() - 371 * 86400_000))),
    finished, topAuthors,
  });
}
