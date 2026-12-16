// An EPUB's reading order, table of contents and part sizes, for the reader.
import { getVerifiedSession } from "@/lib/authServer";
import { bookFor } from "@/lib/access";
import { readerManifest } from "@/lib/epubCache";

export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getVerifiedSession();
  if (!session.user) return Response.json({ message: "Sign in first" }, { status: 401 });
  const book = bookFor(session.user, Number((await ctx.params).id));
  if (!book) return Response.json({ message: "Not found" }, { status: 404 });
  if (book.format !== "epub") return Response.json({ message: "Not an EPUB" }, { status: 400 });
  try {
    return Response.json(await readerManifest(book.file_path));
  } catch (e) {
    return Response.json({ message: `This EPUB couldn't be opened: ${(e as Error).message}` }, { status: 422 });
  }
}
