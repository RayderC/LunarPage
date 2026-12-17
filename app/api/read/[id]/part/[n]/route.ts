// One part of an EPUB, cleaned and scoped for the reader (see lib/epubPart.ts).
import { getVerifiedSession } from "@/lib/authServer";
import { bookFor } from "@/lib/access";
import { readerManifest } from "@/lib/epubCache";
import { cachedPart } from "@/lib/epubPart";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string; n: string }> }) {
  const session = await getVerifiedSession();
  if (!session.user) return Response.json({ message: "Sign in first" }, { status: 401 });
  const p = await ctx.params;
  const book = bookFor(session.user, Number(p.id));
  if (!book || book.format !== "epub") return Response.json({ message: "Not found" }, { status: 404 });
  const m = await readerManifest(book.file_path);
  const n = Number(p.n);
  if (!Number.isInteger(n) || n < 0 || n >= m.spine.length) return Response.json({ message: "Not found" }, { status: 404 });
  try {
    const part = await cachedPart(book.file_path, book.id, m.spine[n].href);
    const { text: _text, ...rest } = part;
    void _text;
    return Response.json({ ...rest, href: m.spine[n].href }, { headers: { "Cache-Control": "private, max-age=300" } });
  } catch (e) {
    return Response.json({ message: (e as Error).message || "That part couldn't be read" }, { status: 500 });
  }
}
