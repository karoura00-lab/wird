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
const PORT = 3102;
const DB_URL = 'postgres://postgres:postgres@127.0.0.1:5433/postgres';

const db = await PGlite.create({ dataDir: 'memory://' });
const server = new PGLiteSocketServer({ db, port: 5433, host: '127.0.0.1' });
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
  args: ['--no-sandbox', '--hide-scrollbars', '--force-device-scale-factor=2', '--autoplay-policy=no-user-gesture-required'],
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const page = await browser.newPage();
await page.setViewport({ width: 430, height: 932, deviceScaleFactor: 2 });
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
page.on('console', (m) => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });

await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle2' });
await wait(800);
await page.screenshot({ path: `${OUT}/01-signin.png` });

await page.type('#email', 'demo@wird.app');
await page.type('#password', 'wird12345');
await page.click('#authForm button[type=submit]');
await page.waitForFunction(() => location.hash === '#/' || location.hash === '', { timeout: 15000 });
await wait(1500);
await page.screenshot({ path: `${OUT}/02-home.png` });

await page.evaluate(() => { location.hash = '#/session'; });
await page.waitForSelector('.ayahCard', { timeout: 15000 });
await wait(900);
await page.screenshot({ path: `${OUT}/03-session.png` });

// review items come first: clear them until a new verse shows up
let shotReveal = false;
for (let i = 0; i < 6; i++) {
  if (await page.$('#reveal')) {
    await page.click('#reveal');
    await wait(600);
    if (!shotReveal) { await page.screenshot({ path: `${OUT}/04-review-reveal.png` }); shotReveal = true; }
    await page.click('.grade[data-grade="solid"]');
    await wait(1600);
    continue;
  }
  if (await page.$('#nextStep')) break;
  await wait(600);
}

// a new verse: listen -> repeat -> hidden -> grade
if (await page.$('#nextStep')) {
  await page.screenshot({ path: `${OUT}/05-listen.png` });
  await page.click('#nextStep');
  await wait(600);
  await page.screenshot({ path: `${OUT}/06-repeat.png` });
  await page.click('#nextStep');
  await wait(600);
  await page.screenshot({ path: `${OUT}/07-hidden.png` });
  await page.click('#reveal');
  await wait(600);
  await page.screenshot({ path: `${OUT}/08-grade.png` });
  await page.click('.grade[data-grade="shaky"]');
  await wait(1800);
}

await page.evaluate(() => { location.hash = '#/progress'; });
await page.waitForSelector('.pip', { timeout: 15000 });
await wait(900);
await page.screenshot({ path: `${OUT}/09-progress.png` });

console.log('shots done');
await browser.close();
await new Promise((r) => web.close(r));
await server.stop();
process.exit(0);
