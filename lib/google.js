// الدخول بحساب جوجل — OAuth 2.0 (authorization code) من غير أي مكتبات خارجية.
// محتاج GOOGLE_CLIENT_ID و GOOGLE_CLIENT_SECRET في env المشروع على فيرسل.

export const GOOGLE_STATE_COOKIE = 'g_oauth_state';
const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

export function googleConfigured() {
  return Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
}

export function baseUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  return `${proto}://${host}`;
}

export function redirectUri(req) {
  return `${baseUrl(req)}/api/auth/google/callback`;
}

export function authUrl(redirect, state) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID,
    redirect_uri: redirect,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `${AUTH_ENDPOINT}?${params.toString()}`;
}

function claimsFromIdToken(idToken) {
  const part = String(idToken || '').split('.')[1] || '';
  const json = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
  return JSON.parse(json);
}

export async function exchangeCode(code, redirect) {
  const body = new URLSearchParams({
    code,
    client_id: process.env.GOOGLE_CLIENT_ID,
    client_secret: process.env.GOOGLE_CLIENT_SECRET,
    redirect_uri: redirect,
    grant_type: 'authorization_code',
  });
  const res = await fetch(TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  if (!res.ok) throw new Error(`google token ${res.status}`);
  const tok = await res.json();
  const c = claimsFromIdToken(tok.id_token);
  return {
    sub: String(c.sub || ''),
    email: String(c.email || '').trim().toLowerCase(),
    emailVerified: c.email_verified !== false,
    name: String(c.name || '').trim(),
  };
}
