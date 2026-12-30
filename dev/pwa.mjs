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
const PORT = 3103;
const DB_URL = 'postgres://postgres:postgres@127.0.0.1:5434/postgres';

const db = await PGlite.create({ dataDir: 'memory://' });
const server = new PGLiteSocketServer({ db, port: 5434, host: '127.0.0.1' });
await server.start();
process.env.DATABASE_URL = DB_URL;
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

const step = (m) => console.log('STEP', m);

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle2' });
await page.type('#email', 'demo@wird.app');
await page.type('#password', 'wird12345');
await page.click('#authForm button[type=submit]');
await page.waitForFunction(() => location.hash === '#/' || location.hash === '', { timeout: 15000 });
await wait(1200);

// manifest + service worker
const manifest = await page.evaluate(async () => {
  const res = await fetch('/manifest.webmanifest');
  return { status: res.status, type: res.headers.get('content-type'), body: await res.json() };
});
console.log('MANIFEST', manifest.status, manifest.type, manifest.body.name, manifest.body.display, manifest.body.icons.map((i) => i.sizes + ':' + i.purpose).join(','));

const swReady = await page.evaluate(() => navigator.serviceWorker.ready.then((r) => !!r.active));
console.log('SW_ACTIVE', swReady);
await page.evaluate(() => navigator.serviceWorker.ready);
await wait(1500);
const cached = await page.evaluate(async () => {
  const keys = await caches.keys();
  const shell = await caches.open(keys.find((k) => k.includes('shell')));
  const urls = (await shell.keys()).map((r) => new URL(r.url).pathname);
  return { keys, shellCount: urls.length, hasIndex: urls.includes('/index.html'), hasFont: urls.includes('/assets/amiri-quran.ttf'), hasSw: urls.includes('/sw.js') };
});
console.log('CACHES', JSON.stringify(cached));

const portion = await page.evaluate(() => {
  const p = JSON.parse(localStorage.getItem('wird:portion') || 'null');
  return p ? { verses: p.verses.length, plan: p.plan.surahName, first: p.verses[0].text.slice(0, 20) } : null;
});
console.log('PORTION', JSON.stringify(portion));

// ---- go offline
await page.setOfflineMode(true);
step('offline');
await page.reload({ waitUntil: 'domcontentloaded' });
await wait(1800);
const offlineHome = await page.evaluate(() => ({
  hasNote: !!document.querySelector('.offlineNote'),
  heading: document.querySelector('h1')?.innerText || '',
  plan: document.querySelector('.card b')?.innerText || '',
}));
console.log('OFFLINE_HOME', JSON.stringify(offlineHome));
await page.screenshot({ path: `${OUT}/pwa-01-offline-home.png` });

await page.evaluate(() => { location.hash = '#/session'; });
await page.waitForSelector('.ayahCard', { timeout: 15000 });
await wait(800);
await page.screenshot({ path: `${OUT}/pwa-02-offline-session.png` });
const sessionInfo = await page.evaluate(() => ({
  bar: document.querySelector('.sessionBar')?.innerText || '',
  ayah: document.querySelector('.ayah')?.innerText?.slice(0, 30) || '',
}));
console.log('OFFLINE_SESSION', JSON.stringify(sessionInfo));

if (await page.$('#reveal')) {
  await page.click('#reveal');
  await wait(500);
  await page.click('.grade[data-grade="solid"]');
  await wait(1200);
}
const queued = await page.evaluate(() => JSON.parse(localStorage.getItem('wird:outbox') || '[]'));
console.log('QUEUED', queued.length, queued[0] ? queued[0].grade : '');
await page.screenshot({ path: `${OUT}/pwa-03-offline-graded.png` });

// ---- back online: the queued grade must reach the server
await page.setOfflineMode(false);
await page.reload({ waitUntil: 'networkidle2' });
await wait(2500);
const after = await page.evaluate(async () => {
  const outbox = JSON.parse(localStorage.getItem('wird:outbox') || '[]');
  const res = await fetch(`/api/progress?off=${new Date().getTimezoneOffset()}`);
  const data = await res.json();
  return { outbox: outbox.length, lines: data.progress ? data.progress.lines : null };
});
console.log('AFTER_SYNC', JSON.stringify(after));
await page.screenshot({ path: `${OUT}/pwa-04-back-online.png` });

await browser.close();
await new Promise((r) => web.close(r));
await server.stop();
process.exit(0);
