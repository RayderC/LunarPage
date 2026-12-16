// The book file itself: for the PDF reader (in ranges) and for downloading (?download=1).
import path from "path";
import { getVerifiedSession } from "@/lib/authServer";
import { bookFor } from "@/lib/access";
import { sendFile } from "@/lib/sendFile";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getVerifiedSession();
  if (!session.user) return new Response("Sign in first", { status: 401 });
  const book = bookFor(session.user, Number((await ctx.params).id));
  if (!book) return new Response("Not found", { status: 404 });
  const download = new URL(req.url).searchParams.get("download") === "1";
  return sendFile(book.file_path, req, { download: download ? path.basename(book.file_path) : undefined });
}
