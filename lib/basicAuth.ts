import bcrypt from "bcryptjs";
import crypto from "crypto";
import db from "./db";
import { checkRateLimit, isRateLimited } from "./rateLimit";
import { headerIp } from "./clientIp";

const DUMMY_HASH = bcrypt.hashSync("not-a-real-password", 10);

export interface BasicAuthUser {
  id: number;
  username: string;
  isAdmin: boolean;
}

// OPDS readers (KOReader, Panels, Moon+ …) send credentials as HTTP Basic on every request. Accounts made
// by Amethyst have no password, so each person also gets a personal OPDS key (Settings → Reading apps):
// it works as the password, or in the address itself (/opds/k/<key>) for readers that can't do Basic.
export function parseBasic(header: string | null): { username: string; password: string } | null {
  if (!header) return null;
  if (!header.toLowerCase().startsWith("basic ")) return null;
  try {
    const decoded = Buffer.from(header.slice(6).trim(), "base64").toString("utf8");
    const idx = decoded.indexOf(":");
    if (idx < 0) return null;
    return { username: decoded.slice(0, idx), password: decoded.slice(idx + 1) };
  } catch {
    return null;
  }
}

type AuthRow = { id: number; username: string; password: string; opds_key: string; is_admin: number };

const recent = new Map<string, { hash: string; until: number }>();
const REMEMBER_MS = 60_000;
const cacheKey = (header: string) => crypto.createHash("sha256").update(header).digest("hex");

const sameKey = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

/** A new random OPDS key. */
export const newOpdsKey = () => crypto.randomBytes(18).toString("base64url");

/** The person a key in the address belongs to. */
export function userForOpdsKey(key: string, ip: string): BasicAuthUser | null {
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(key) || isRateLimited(`opds:${ip}`, 10)) return null;
  const row = db.prepare("SELECT id, username, is_admin FROM users WHERE opds_key = ?").get(key) as AuthRow | undefined;
  if (!row) { checkRateLimit(`opds:${ip}`, 10, 60_000); return null; }
  return { id: row.id, username: row.username, isAdmin: row.is_admin === 1 };
}

export async function authenticateBasic(req: { headers: Headers }): Promise<BasicAuthUser | null> {
  const header = req.headers.get("authorization");
  const creds = parseBasic(header);
  if (!creds) return null;

  const key = cacheKey(header!);
  const name = creds.username.toLowerCase();
  const hit = recent.get(key);
  const row = db
    .prepare("SELECT id, username, password, opds_key, is_admin FROM users WHERE LOWER(username) = ?")
    .get(name) as AuthRow | undefined;
  const user = row && { id: row.id, username: row.username, isAdmin: row.is_admin === 1 };

  // Still valid only while the password and key are unchanged, so changing either takes effect at once.
  if (hit && hit.until > Date.now() && row && hit.hash === row.password + row.opds_key) return user!;

  const ip = headerIp((n) => req.headers.get(n));
  // Only failures count: a reader opening a library sends many correct requests at once.
  if (isRateLimited(`opds:${ip}`, 10) || isRateLimited(`opds-user:${name}`, 30)) return null;

  let ok = false;
  if (!row) await bcrypt.compare(creds.password, DUMMY_HASH);
  else if (row.opds_key && sameKey(creds.password, row.opds_key)) ok = true;
  else if (row.password && !row.password.startsWith("!")) ok = await bcrypt.compare(creds.password, row.password);
  if (!ok || !row) {
    checkRateLimit(`opds:${ip}`, 10, 60_000);
    checkRateLimit(`opds-user:${name}`, 30, 10 * 60_000);
    return null;
  }

  if (recent.size > 500) recent.clear();
  recent.set(key, { hash: row.password + row.opds_key, until: Date.now() + REMEMBER_MS });
  return user!;
}

export const BASIC_CHALLENGE = 'Basic realm="LunarPage OPDS", charset="UTF-8"';
