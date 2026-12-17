// A file from inside an EPUB (its pictures, styles, fonts and media), for the reader. The chapters themselves
// come cleaned through /api/read/<id>/part/<n>; anything opened here directly still gets a CSP that forbids
// scripts, and may only be framed by the app itself.
import path from "path";
import { getVerifiedSession } from "@/lib/authServer";
import { bookFor } from "@/lib/access";
import { readEntry } from "@/lib/zip";

export const runtime = "nodejs";

const TYPES: Record<string, string> = {
  xhtml: "application/xhtml+xml", xht: "application/xhtml+xml", xml: "application/xhtml+xml", html: "text/html", htm: "text/html",
  css: "text/css", jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
  ttf: "font/ttf", otf: "font/otf", woff: "font/woff", woff2: "font/woff2", mp3: "audio/mpeg", m4a: "audio/mp4", mp4: "video/mp4",
};

const CSP = [
  "default-src 'none'", "script-src 'none'", "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob:",
  "font-src 'self' data:", "media-src 'self'", "frame-ancestors 'self'", "base-uri 'self'", "form-action 'none'",
].join("; ");

export async function GET(_req: Request, ctx: { params: Promise<{ id: string; path: string[] }> }) {
  const session = await getVerifiedSession();
  if (!session.user) return new Response("Sign in first", { status: 401 });
  const p = await ctx.params;
  const book = bookFor(session.user, Number(p.id));
  if (!book || book.format !== "epub") return new Response("Not found", { status: 404 });
  const name = p.path.map((s) => decodeURIComponent(s)).join("/");
  if (name.split("/").some((s) => s === ".." || s === ".")) return new Response("Not found", { status: 404 });
  let data: Buffer | null;
  try { data = await readEntry(book.file_path, name); } catch { data = null; }
  if (!data) return new Response("Not found", { status: 404 });
  const ext = path.extname(name).slice(1).toLowerCase();
  let type = TYPES[ext] ?? "application/octet-stream";
  // XHTML with an HTML doctype and no XML namespace reads better as HTML than failing to parse as XML.
  if (type === "application/xhtml+xml" && !/xmlns\s*=\s*["']http:\/\/www\.w3\.org\/1999\/xhtml/.test(data.subarray(0, 4000).toString("utf8"))) type = "text/html";
  return new Response(new Uint8Array(data), {
    headers: {
      "Content-Type": type.startsWith("text/") || type.includes("xml") ? `${type}; charset=utf-8` : type,
      "Content-Security-Policy": CSP,
      "X-Frame-Options": "SAMEORIGIN",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, max-age=3600",
    },
  });
}
