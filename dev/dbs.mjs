import postgres from 'postgres';
import fs from 'node:fs';
const url = fs.readFileSync('/tmp/dburl2','utf8').trim();
const sql = postgres(url, { max: 1, prepare: false, ssl: 'require', onnotice: () => {} });
try { console.log(await sql.unsafe(`select datname from pg_database order by 1`)); } catch(e){ console.log('ERR', e.message); }
try { console.log(await sql.unsafe(`select current_database()`)); } catch(e){}
await sql.end();
