// (admin) Scan the libraries for new, changed and missing files now.  POST → counts.  GET → whether one is running.
import type { NextApiRequest, NextApiResponse } from "next";
import { requireAdmin } from "../../lib/opsApi";
import { scanAll, isScanning } from "../../lib/library";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!(await requireAdmin(req, res))) return;
  if (req.method === "GET") return res.json({ scanning: isScanning() });
  if (req.method !== "POST") return res.status(405).end();
  res.json(await scanAll());
}
