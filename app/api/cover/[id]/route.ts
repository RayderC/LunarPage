// A book's cover. ?v= (the cover's timestamp) makes it cacheable for a long time; ?small=1 is a copy sized for the pages.
import path from "path";
import db, { COVERS_DIR } from "@/lib/db";
import { getVerifiedSession } from "@/lib/authServer";
import { canSeeBook } from "@/lib/access";
import { sendFile } from "@/lib/sendFile";
import { smallCover } from "@/lib/smallCover";

export const runtime = "nodejs";

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const session = await getVerifiedSession();
  if (!session.user) return new Response("Sign in first", { status: 401 });
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || !canSeeBook(session.user, id)) return new Response("Not found", { status: 404 });
  const row = db.prepare("SELECT cover FROM books WHERE id = ?").get(id) as { cover: string } | undefined;
  if (!row?.cover) return new Response("No cover", { status: 404 });
  const q = new URL(req.url).searchParams;
  // v=0 means the page doesn't know the timestamp, so the browser has to check each time.
  const versioned = Number(q.get("v")) > 0;
  const cover = path.join(COVERS_DIR, path.basename(row.cover));
  return sendFile(q.get("small") === "1" ? await smallCover(cover) : cover, req, { cache: versioned ? "private, max-age=31536000, immutable" : "private, no-cache" });
}
