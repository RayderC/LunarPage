// Search inside an EPUB: ?q=  → up to 200 hits { part, frac, snippet } in reading order.
import * as cheerio from "cheerio";
import { getVerifiedSession } from "@/lib/authServer";
import { bookFor } from "@/lib/access";
import { readerManifest } from "@/lib/epubCache";
import { readText } from "@/lib/zip";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getVerifiedSession();
  if (!session.user) return Response.json({ message: "Sign in first" }, { status: 401 });
  const book = bookFor(session.user, Number((await ctx.params).id));
  if (!book || book.format !== "epub") return Response.json({ message: "Not found" }, { status: 404 });
  const q = (new URL(req.url).searchParams.get("q") ?? "").trim().slice(0, 100);
  if (q.length < 2) return Response.json([]);
  const m = await readerManifest(book.file_path);
  const needle = q.toLowerCase();
  const hits: { part: number; frac: number; offset: number; snippet: string }[] = [];
  for (let part = 0; part < m.spine.length && hits.length < 200; part++) {
    const html = await readText(book.file_path, m.spine[part].href).catch(() => null);
    if (!html) continue;
    const $ = cheerio.load(html);
    $("script, style").remove();
    // Same text the reader counts offsets in: the body's text content.
    const text = $("body").text();
    const lower = text.toLowerCase();
    for (let i = lower.indexOf(needle); i >= 0 && hits.length < 200; i = lower.indexOf(needle, i + needle.length)) {
      const a = Math.max(0, i - 60), b = Math.min(text.length, i + needle.length + 60);
      hits.push({ part, frac: text.length ? i / text.length : 0, offset: i, snippet: (a > 0 ? "…" : "") + text.slice(a, b).replace(/\s+/g, " ").trim() + (b < text.length ? "…" : "") });
    }
  }
  return Response.json(hits);
}
