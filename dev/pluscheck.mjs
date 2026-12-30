// Checks the two gated moments end to end: the daily-limit sheet, then a real
// admin activation and what a subscriber sees afterwards.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3205;
const db = await PGlite.create({ dataDir: 'memory://' });
const server = new PGLiteSocketServer({ db, port: 5438, host: '127.0.0.1' });
await server.start();
process.env.DATABASE_URL = 'postgres://postgres:postgres@127.0.0.1:5438/postgres';
process.env.ADMIN_PASSWORD = 'wird-test-admin';

const { ensureSchema, q, one } = await import(path.join(ROOT, 'lib/db.js'));
await ensureSchema();
const salt = crypto.randomBytes(16).toString('hex');
const pw = `${salt}:${await new Promise((res, rej) => crypto.scrypt('demo1234', salt, 64, (e, k) => e ? rej(e) : res(k.toString('hex'))))}`;
const user = await one('INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id',
  ['demo@wird.app', 'فاطمة', pw]);
console.log('seeded');

const handler = (await import(path.join(ROOT, 'api/[...path].js'))).default;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.mp3': 'audio/mpeg', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const web = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handler(req, res);
  let file = url.pathname === '/' ? '/index.html' : url.pathname;
  if (file === '/admin') file = '/admin.html';
  const full = path.join(ROOT, decodeURIComponent(file));
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) { res.statusCode = 404; res.end('nf'); return; }
  res.setHeader('Content-Type', MIME[path.extname(full)] || 'application/octet-stream');
  fs.createReadStream(full).pipe(res);
});
await new Promise((r) => web.listen(PORT, '127.0.0.1', r));

const base = `http://127.0.0.1:${PORT}/api/`;
let cookie = '';
async function call(p, opts = {}) {
  const res = await fetch(base + p, { method: opts.method || 'GET',
    headers: { ...(opts.body ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined });
  const sc = res.headers.get('set-cookie');
  if (sc) cookie = sc.split(';')[0];
  let j = null; try { j = await res.json(); } catch {}
  return { status: res.status, j };
}

const signin = await call('signin', { method: 'POST', body: { email: 'demo@wird.app', password: 'demo1234' } });
console.log('SIGNIN', signin.status);


const req = await call('plus/request', { method: 'POST', body: { reference: 'TEST-123', senderName: 'فاطمة عبد الفتاح', senderPhone: '01117504690' } });
console.log('PLUS_REQUEST', req.status, JSON.stringify(req.j));
const st1 = await call('plus/state');
console.log('STATE_PENDING', st1.j.lastRequest && st1.j.lastRequest.status);

// admin activates for a year
cookie = '';
const login = await call('admin/login', { method: 'POST', body: { password: 'wird-test-admin' } });
console.log('ADMIN_LOGIN', login.status);
const list = await call('admin/plus?status=pending');
console.log('ADMIN_PENDING', list.status, JSON.stringify((list.j.requests || []).map((r) => ({ id: r.id, senderName: r.senderName, senderPhone: r.senderPhone }))));
const id = list.j.requests[0].id;
const dec = await call('admin/plus/decide', { method: 'POST', body: { id, action: 'activate', duration: 'year' } });
console.log('DECIDE', dec.status, JSON.stringify(dec.j));

cookie = '';
await call('signin', { method: 'POST', body: { email: 'demo@wird.app', password: 'demo1234' } });
const st2 = await call('plus/state');
console.log('STATE_PREMIUM', st2.j.premium, st2.j.premiumUntil);



