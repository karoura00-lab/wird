import postgres from 'postgres';
import fs from 'node:fs';
const url = fs.readFileSync('/tmp/dburl2','utf8').trim();
const key = fs.readFileSync('/tmp/cronsecret','utf8').trim();
const sql = postgres(url, { max: 2, prepare: false, ssl: 'require', onnotice: () => {} });
async function tryq(label, q, params=[]) {
  try { const r = await sql.unsafe(q, params); console.log(label, 'OK', JSON.stringify(r).slice(0,200)); return r; }
  catch (e) { console.log(label, 'ERR', (e.message||'').slice(0,200)); return null; }
}
await tryq('version', `select version() as v`);
await tryq('avail', `select name, default_version from pg_available_extensions where name in ('pg_cron','pg_net') order by name`);
await tryq('create pg_cron', `create extension if not exists pg_cron`);
await tryq('create pg_net', `create extension if not exists pg_net`);
const jobs = await tryq('existing jobs', `select jobid, jobname, schedule from cron.job`);
if (jobs && jobs.length) for (const j of jobs) await tryq('unschedule '+j.jobid, `select cron.unschedule(${Number(j.jobid)})`);
const cmd = `select net.http_post(url := 'https://wird-iota-ten.vercel.app/api/push/run', headers := '{"Content-Type":"application/json","x-cron-key":"${key}"}'::jsonb, body := '{}'::jsonb)`;
await tryq('schedule', `select cron.schedule('wird-reminders', '*/15 * * * *', $cmd$${cmd}$cmd$)`);
await tryq('jobs now', `select jobid, jobname, schedule, active from cron.job`);
await sql.end();
