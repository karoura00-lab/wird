import postgres from 'postgres';
import fs from 'node:fs';
const url = fs.readFileSync('/tmp/dburl2','utf8').trim();
const sql = postgres(url, { max: 1, prepare: false, ssl: 'require', onnotice: () => {} });
const q = '';
const sortKey='created_at', dir='DESC';
const orderBy = {email:'u.email',created_at:'u.created_at',last_activity:'last_activity',verses_done:'verses_done',grades_count:'grades_count'}[sortKey];
try {
  const rows = await sql.unsafe(
    `SELECT u.id, u.email, u.name, u.created_at,
            (SELECT max(g.created_at) FROM grades g WHERE g.user_id = u.id) AS last_activity,
            (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login,
            (SELECT count(*) FROM verses v WHERE v.user_id = u.id AND v.introduced_at IS NOT NULL)::int AS verses_done,
            (SELECT count(*) FROM grades g WHERE g.user_id = u.id)::int AS grades_count,
            (SELECT p.surah FROM plans p WHERE p.user_id = u.id AND p.active = true ORDER BY p.id DESC LIMIT 1) AS surah
       FROM users u
      WHERE ($1 = '' OR u.email ILIKE '%' || $1 || '%' OR u.name ILIKE '%' || $1 || '%')
      ORDER BY ${orderBy} ${dir} NULLS LAST
      LIMIT 500`, [q]);
  console.log('rows', rows.length, JSON.stringify(rows.slice(0,3)));
} catch(e) { console.log('ROWS_ERR', e.message); }
try {
  const t = await sql.unsafe(`SELECT (SELECT count(*) FROM users)::int AS users,
     (SELECT count(DISTINCT g.user_id) FROM grades g WHERE g.created_at > now() - interval '7 days')::int AS active7,
     (SELECT count(*) FROM plans WHERE active = true)::int AS plans`);
  console.log('totals', JSON.stringify(t));
} catch(e) { console.log('TOTALS_ERR', e.message); }
await sql.end();
