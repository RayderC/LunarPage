// (admin) Puts finished uploads into the library.  POST { uploadId, libraryId?, title?, author? } → { id, duplicate }
import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../../lib/opsApi";
import { isUploadId } from "../../../lib/uploadStage";
import { uploadStage, addBookFile } from "../../../lib/ingest";

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== "POST") return res.status(405).end();
  const s = await requireAdmin(req, res);
  if (!s) return;
  const { uploadId, libraryId, title, author } = req.body ?? {};
  if (!isUploadId(uploadId)) return res.status(400).json({ message: "Nothing to import" });
  const up = uploadStage().finished(uploadId, s.user!.id);
  if (!up) return res.status(404).json({ message: "That upload isn't finished or has gone" });
  try {
    const r = await addBookFile(up.file, up.name, {
      libraryId: Number.isInteger(libraryId) ? libraryId : null,
      title: typeof title === "string" ? title.trim().slice(0, 300) : undefined,
      author: typeof author === "string" ? author.trim().slice(0, 200) : undefined,
      source: "upload",
    });
    uploadStage().cancel(uploadId);
    res.json(r);
  } catch (e) {
    uploadStage().cancel(uploadId);
    res.status(400).json({ message: `That file couldn't be read: ${(e as Error).message}` });
  }
}
