// Admin access for وِرد: a password kept in an env var (never in the repo) and a
// signed cookie. Nothing here can read passwords or tokens; it only counts.
import crypto from 'node:crypto';

export const ADMIN_COOKIE = 'wird_admin';

export function adminConfigured() {
  return !!process.env.ADMIN_PASSWORD;
}

function token() {
  return crypto.createHmac('sha256', String(process.env.ADMIN_PASSWORD || 'unset'))
    .update('wird-admin-v1')
    .digest('hex');
}

export function adminCookieValue() {
  return token();
}

export function checkPassword(given) {
  if (!adminConfigured()) return false;
  const a = Buffer.from(String(given || ''));
  const b = Buffer.from(String(process.env.ADMIN_PASSWORD));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export function isAdmin(cookieHeader) {
  if (!adminConfigured()) return false;
  const raw = String(cookieHeader || '');
  const hit = raw.split(';').map((p) => p.trim()).find((p) => p.startsWith(`${ADMIN_COOKIE}=`));
  if (!hit) return false;
  const given = decodeURIComponent(hit.slice(ADMIN_COOKIE.length + 1));
  const want = token();
  const a = Buffer.from(given);
  const b = Buffer.from(want);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export const COOKIE_ATTRS = 'Path=/; HttpOnly; SameSite=Lax; Max-Age=43200';
