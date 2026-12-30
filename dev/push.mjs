// Local run for وِرد: real Postgres engine (PGlite) over a socket, the real API
// handlers, the real static frontend, then screenshots with Chrome.
// Dev harness only — production runs on Vercel with Neon Postgres.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = 3105;
const DB_URL = 'postgres://postgres:postgres@127.0.0.1:5436/postgres';

const db = await PGlite.create({ dataDir: 'memory://' });
const server = new PGLiteSocketServer({ db, port: 5436, host: '127.0.0.1' });
await server.start();
process.env.DATABASE_URL = DB_URL;
process.env.VAPID_PUBLIC_KEY = 'BE0Bns3HNWTbis0EbH8hrhbNki3J02Ok3fdjU5s0Oe8TusiqbwLhdxS8-Y169ODlbn3CBcvyvU2-5w4UD6A4u2Y';
process.env.VAPID_PRIVATE_KEY = '4meMxIXrsyY2vbFg9hJY1NRuVjLm3ckmA0nji2mzVBg';
process.env.VAPID_SUBJECT = 'mailto:fatmaabdelfatah349@gmail.com';
process.env.CRON_SECRET = 'test-secret';
console.log('pglite socket up on 5433');

const { seed } = await import(path.join(ROOT, 'scripts/seed.mjs'));
await seed();

const handler = (await import(path.join(ROOT, 'api/[...path].js'))).default;
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.mp3': 'audio/mpeg' };

const web = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  if (url.pathname.startsWith('/api/')) return handler(req, res);
  const file = url.pathname === '/' ? '/index.html' : url.pathname;
  const full = path.join(ROOT, decodeURIComponent(file));
  if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
    res.statusCode = 404; res.end('not found'); return;
  }
  res.setHeader('Content-Type', MIME[path.extname(full)] || 'application/octet-stream');
  fs.createReadStream(full).pipe(res);
});
await new Promise((r) => web.listen(PORT, '127.0.0.1', r));
console.log('web on', PORT);


const puppeteer = (await import('puppeteer-core')).default;
const OUT = '/downloads/wird';
fs.mkdirSync(OUT, { recursive: true });
const browser = await puppeteer.launch({
  executablePath: '/usr/bin/google-chrome',
  headless: 'new',
  args: ['--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=2'],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
const origin = `http://127.0.0.1:${PORT}`;
await browser.defaultBrowserContext().overridePermissions(origin, ['notifications']);

await page.goto(`${origin}/`, { waitUntil: 'networkidle2' });
await page.type('#email', 'demo@wird.app');
await page.type('#password', 'wird12345');
await page.click('#authForm button[type=submit]');
await page.waitForFunction(() => location.hash === '#/' || location.hash === '', { timeout: 15000 });
await wait(1500);
await page.evaluate(() => navigator.serviceWorker.ready);
await wait(800);

const now = new Date();
const hhmm = String(now.getHours()).padStart(2, '0') + ':' + String(now.getMinutes()).padStart(2, '0');
console.log('LOCAL_TIME', hhmm);

const sub = await page.evaluate(async (time) => {
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return { perm };
  const reg = await navigator.serviceWorker.ready;
  const keyRes = await fetch('/api/push/key').then((r) => r.json());
  const pad = '='.repeat((4 - (keyRes.publicKey.length % 4)) % 4);
  const raw = atob((keyRes.publicKey + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const key = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) key[i] = raw.charCodeAt(i);
  const s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
  const res = await fetch('/api/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ subscription: s.toJSON(), time, tzOffset: new Date().getTimezoneOffset() }),
  });
  return { perm, subscribe: res.status, endpoint: s.endpoint.slice(0, 40) };
}, hhmm);
console.log('SUBSCRIBE', JSON.stringify(sub));

const stateRes = await page.evaluate(async () => {
  const r = await fetch('/api/push/state?off=-120');
  return { status: r.status, body: await r.text() };
});
console.log('PUSH_STATE', JSON.stringify(stateRes));
await page.reload({ waitUntil: 'networkidle2' });
await wait(5000);
const body = await page.evaluate(() => document.querySelector('main').innerText.slice(0, 200).replace(/\n+/g, ' | '));
console.log('BODY', body);
const card = await page.evaluate(() => {
  const el = document.querySelector('#reminderCard');
  return el ? el.innerText.replace(/\n+/g, ' | ') : null;
});
console.log('CARD', card);
await page.screenshot({ path: `${OUT}/push-01-settings.png` });

// send one now
const test = await page.evaluate(async () => {
  const res = await fetch('/api/push/test', { method: 'POST' });
  return { status: res.status, body: await res.json() };
});
console.log('TEST_SEND', JSON.stringify(test.body));

await wait(3000);
const notes = await page.evaluate(async () => {
  const reg = await navigator.serviceWorker.ready;
  const list = await reg.getNotifications();
  return list.map((n) => ({ title: n.title, body: n.body, tag: n.tag }));
});
console.log('NOTIFICATIONS', JSON.stringify(notes));
await page.screenshot({ path: `${OUT}/push-02-after.png` });

// the scheduler path: same minute, wird not done -> sends
const run = await fetch(`${origin}/api/push/run?key=test-secret`, { method: 'POST' }).then((r) => r.json());
console.log('CRON_RUN', JSON.stringify(run));

// wrong key must be refused
const bad = await fetch(`${origin}/api/push/run?key=nope`, { method: 'POST' });
console.log('CRON_BAD_KEY', bad.status);

await browser.close();
await new Promise((r) => web.close(r));
await server.stop();
process.exit(0);
