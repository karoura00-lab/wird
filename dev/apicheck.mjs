import http from 'node:http';
import path from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
const ROOT='/workspace/apps/wird';
const db = await PGlite.create({ dataDir: 'memory://' });
const server = new PGLiteSocketServer({ db, port: 5435, host: '127.0.0.1' });
await server.start();
process.env.DATABASE_URL='postgres://postgres:postgres@127.0.0.1:5435/postgres';
const { seed } = await import(path.join(ROOT,'scripts/seed.mjs'));
await seed();
const handler = (await import(path.join(ROOT,'api/[...path].js'))).default;
const web = http.createServer((req,res)=>{ if(req.url.startsWith('/api/')) return handler(req,res); res.end('x'); });
await new Promise(r=>web.listen(3104,'127.0.0.1',r));
const base='http://127.0.0.1:3104';
const r = await fetch(base+'/api/signin',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({email:'demo@wird.app',password:'wird12345'})});
const cookie = r.headers.getSetCookie ? r.headers.getSetCookie()[0].split(';')[0] : r.headers.get('set-cookie').split(';')[0];
console.log('signin', r.status);
for (const p of ['state','portion','next']) {
  const res = await fetch(base+'/api/'+p+'?off=-120',{headers:{cookie}});
  const txt = await res.text();
  console.log(p, res.status, txt.slice(0,160));
}
await new Promise(r=>web.close(r)); await server.stop(); process.exit(0);
