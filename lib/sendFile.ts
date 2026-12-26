// Sending a file from disk as a Response, with Range support (PDF.js and phone readers fetch big files in pieces).
import fs from "fs";
import { Readable } from "stream";

const TYPES: Record<string, string> = {
  epub: "application/epub+zip", pdf: "application/pdf",
  jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", gif: "image/gif", webp: "image/webp", svg: "image/svg+xml",
};
export const typeFor = (file: string) => TYPES[file.split(".").pop()!.toLowerCase()] ?? "application/octet-stream";

export function sendFile(file: string, req: Request, opts: { type?: string; download?: string; cache?: string } = {}): Response {
  let st: fs.Stats;
  try { st = fs.statSync(file); } catch { return new Response("Not found", { status: 404 }); }
  const headers = new Headers({
    "Content-Type": opts.type ?? typeFor(file),
    "Accept-Ranges": "bytes",
    "Cache-Control": opts.cache ?? "private, max-age=0, must-revalidate",
    "Last-Modified": st.mtime.toUTCString(),
    "X-Content-Type-Options": "nosniff",
  });
  if (opts.download) headers.set("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(opts.download)}`);
  // The browser's copy is still current (HTTP dates only go down to the second).
  const since = Date.parse(req.headers.get("if-modified-since") ?? "");
  if (!req.headers.has("range") && since >= Math.floor(st.mtimeMs / 1000) * 1000) return new Response(null, { status: 304, headers });
  const range = req.headers.get("range")?.match(/^bytes=(\d*)-(\d*)$/);
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : st.size - Number(range[2]);
    let end = range[1] && range[2] ? Number(range[2]) : st.size - 1;
    start = Math.max(0, start); end = Math.min(end, st.size - 1);
    if (start > end || start >= st.size) {
      headers.set("Content-Range", `bytes */${st.size}`);
      return new Response(null, { status: 416, headers });
    }
    headers.set("Content-Range", `bytes ${start}-${end}/${st.size}`);
    headers.set("Content-Length", String(end - start + 1));
    return new Response(Readable.toWeb(fs.createReadStream(file, { start, end })) as ReadableStream, { status: 206, headers });
  }
  headers.set("Content-Length", String(st.size));
  return new Response(Readable.toWeb(fs.createReadStream(file)) as ReadableStream, { status: 200, headers });
}
