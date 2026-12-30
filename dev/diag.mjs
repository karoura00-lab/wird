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
const PORT = 3107;
const DB_URL = 'postgres://postgres:postgres@127.0.0.1:5438/postgres';

const db = await PGlite.create({ dataDir: 'memory://' });
const server = new PGLiteSocketServer({ db, port: 5438, host: '127.0.0.1' });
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
const browser = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
page.on('console', (m) => console.log('CONSOLE[' + m.type() + ']', m.text()));
page.on('pageerror', (e) => console.log('PAGEERR', e.message));
page.on('requestfailed', (r) => console.log('REQFAIL', r.url(), r.failure() && r.failure().errorText));
await page.goto(`http://127.0.0.1:${PORT}/`, { waitUntil: 'networkidle2' });
await new Promise((r) => setTimeout(r, 2500));
console.log('MAIN', await page.evaluate(() => document.querySelector('main').innerText.slice(0, 120)));
await page.type('#email', 'demo@wird.app');
await page.type('#password', 'wird12345');
await page.click('#authForm button[type=submit]');
await new Promise((r) => setTimeout(r, 5000));
console.log('MAIN2', await page.evaluate(() => document.querySelector('main').innerText.slice(0, 200).replace(/\n+/g, ' | ')));
console.log('CARD', await page.evaluate(() => !!document.querySelector('#reminderCard')));
await browser.close();
await new Promise((r) => web.close(r));
await server.stop();
process.exit(0);
