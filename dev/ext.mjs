import postgres from 'postgres';
import fs from 'node:fs';
const url = fs.readFileSync('/tmp/dburl2','utf8').trim();
const sql = postgres(url, { max: 1, prepare: false, ssl: 'require', onnotice: () => {} });
const rows = await sql.unsafe(`select name from pg_available_extensions where name ilike '%http%' or name ilike '%net%' or name ilike '%cron%' order by 1`);
console.log(rows.map(r=>r.name).join(', ') || 'none');
await sql.end();
