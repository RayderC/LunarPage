import type { NextApiRequest, NextApiResponse } from "next";
import db from "../../../lib/db";
import { getApiSession } from "../../../lib/auth";

export default async function handler(req: NextApiRequest, res: NextApiResponse) {
  const session = await getApiSession(req, res);
  if (!session.user?.isAdmin) {
    res.status(403).json({ message: "Forbidden" });
    return;
  }

  if (req.method === "GET") {
    const users = db
      .prepare(`SELECT id, username, email, is_admin, created_at, amethyst_id IS NOT NULL AS amethyst, password LIKE '!sso-%' AS no_password,
                all_libraries, (SELECT json_group_array(library_id) FROM user_libraries ul WHERE ul.user_id = users.id) AS library_ids
                FROM users ORDER BY created_at DESC`)
      .all() as { library_ids: string }[];
    res.json(users.map((u) => ({ ...u, library_ids: JSON.parse(u.library_ids) as number[] })));
    return;
  }

  res.status(405).end();
}
