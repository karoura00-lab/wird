// Web Push for وِرد: a daily reminder at the time the learner chose, only when
// today's wird is still not done. Free stack: the browser's own push service,
// VAPID keys generated once, subscriptions kept in Postgres.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const webpush = require('web-push');
import { q, one } from './db.js';
import { toAr } from './engine.js';

let configured = false;
export function pushReady() {
  const pub = process.env.VAPID_PUBLIC_KEY;
  const priv = process.env.VAPID_PRIVATE_KEY;
  if (!pub || !priv) return false;
  if (!configured) {
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || 'mailto:reminders@example.com', pub, priv);
    configured = true;
  }
  return true;
}

export function publicKey() {
  return process.env.VAPID_PUBLIC_KEY || null;
}

export async function saveSubscription({ userId, subscription, reminderTime, tzOffset }) {
  const { endpoint, keys } = subscription || {};
  if (!endpoint || !keys || !keys.p256dh || !keys.auth) throw new Error('subscription غير مكتمل');
  const time = /^\d{2}:\d{2}$/.test(String(reminderTime || '')) ? reminderTime : '20:00';
  const off = Number.isFinite(Number(tzOffset)) ? Number(tzOffset) : 0;
  const row = await one(
    `INSERT INTO push_subs (user_id, endpoint, p256dh, auth, reminder_time, tz_offset, enabled)
     VALUES ($1,$2,$3,$4,$5,$6,true)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = $1, p256dh = $3, auth = $4,
       reminder_time = $5, tz_offset = $6, enabled = true
     RETURNING id, reminder_time, tz_offset`,
    [userId, endpoint, keys.p256dh, keys.auth, time, off]);
  return row;
}

export async function dropSubscription(userId, endpoint) {
  if (endpoint) await q('DELETE FROM push_subs WHERE user_id = $1 AND endpoint = $2', [userId, endpoint]);
  else await q('DELETE FROM push_subs WHERE user_id = $1', [userId]);
}

export async function listSubscriptions(userId) {
  return q('SELECT id, endpoint, p256dh, auth, reminder_time, tz_offset, enabled FROM push_subs WHERE user_id = $1', [userId]);
}

async function send(row, payload) {
  try {
    await webpush.sendNotification(
      { endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } },
      JSON.stringify(payload),
      { TTL: 3600, urgency: 'normal' });
    await q('UPDATE push_subs SET last_sent_at = now() WHERE id = $1', [row.id]);
    return true;
  } catch (err) {
    // 404/410 means the browser dropped the subscription for good
    if (err && (err.statusCode === 404 || err.statusCode === 410)) {
      await q('DELETE FROM push_subs WHERE id = $1', [row.id]);
    }
    return false;
  }
}

export async function sendToUser(userId, payload) {
  const rows = await listSubscriptions(userId);
  let sent = 0;
  for (const row of rows) if (await send(row, payload)) sent += 1;
  return { sent, total: rows.length };
}

// What is left of today's wird for this learner, in their own day.
export async function todaySummary(userId, tzOffset) {
  const off = Number.isFinite(Number(tzOffset)) ? Number(tzOffset) : 0;
  const now = new Date();
  const shifted = new Date(now.getTime() - off * 60000);
  shifted.setUTCHours(0, 0, 0, 0);
  const start = new Date(shifted.getTime() + off * 60000);

  const plan = await one(
    `SELECT id, surah, from_ayah, to_ayah, daily FROM plans
      WHERE user_id = $1 AND active = true ORDER BY id DESC LIMIT 1`, [userId]);
  if (!plan) return null;

  const rows = await q(
    `SELECT introduced_at, last_seen, due_at FROM verses WHERE plan_id = $1`, [plan.id]);
  const introducedToday = rows.filter((r) => r.introduced_at && new Date(r.introduced_at) >= start).length;
  const remainingNew = Math.max(0, plan.daily - introducedToday);
  const dueNow = rows.filter((r) => r.due_at && new Date(r.due_at) <= now && r.introduced_at).length;
  const untouched = rows.filter((r) => !r.introduced_at).length;
  return {
    plan, start, introducedToday, remainingNew, dueNow, untouched,
    done: introducedToday >= plan.daily && dueNow === 0,
  };
}

export function reminderText(summary) {
  if (!summary) return null;
  const parts = [];
  if (summary.remainingNew > 0) parts.push(`${toAr(summary.remainingNew)} ${summary.remainingNew === 1 ? 'آية جديدة' : 'آيات جديدة'}`);
  if (summary.dueNow > 0) parts.push(`${toAr(summary.dueNow)} للمراجعة`);
  const left = parts.length ? parts.join(' و') : 'شوية مراجعة';
  return {
    title: 'وِرد النهاردة لسه مستنيك',
    body: `فاضل ${left}. عشر دقايق وتبقى خلصت.`,
    url: '/#/session',
  };
}

// Called by the scheduler: send to everyone whose local reminder time is now.
export async function runDueReminders(now = new Date(), windowMinutes = 0) {
  const rows = await q(
    `SELECT id, user_id, endpoint, p256dh, auth, reminder_time, tz_offset, last_sent_at
       FROM push_subs WHERE enabled = true`);
  let sent = 0;
  const details = [];
  for (const row of rows) {
    const off = Number(row.tz_offset) || 0;
    const local = new Date(now.getTime() - off * 60000);
    const hh = String(local.getUTCHours()).padStart(2, '0');
    const mm = String(local.getUTCMinutes()).padStart(2, '0');
    const nowMinutes = local.getUTCHours() * 60 + local.getUTCMinutes();
    const [rh, rm] = String(row.reminder_time).split(':').map(Number);
    const dueMinutes = rh * 60 + rm;
    const hit = windowMinutes > 0
      ? nowMinutes >= dueMinutes && nowMinutes - dueMinutes <= windowMinutes
      : `${hh}:${mm}` === row.reminder_time;
    if (!hit) continue;
    // never twice in the same day, whichever scheduler fired first
    if (row.last_sent_at && now.getTime() - new Date(row.last_sent_at).getTime() < 20 * 3600 * 1000) {
      details.push({ id: row.id, skipped: 'already-sent-today' });
      continue;
    }
    const summary = await todaySummary(row.user_id, off);
    if (!summary || summary.done) { details.push({ id: row.id, skipped: 'done' }); continue; }
    const payload = reminderText(summary);
    const ok = await send(row, payload);
    if (ok) sent += 1;
    details.push({ id: row.id, sent: ok, left: summary.remainingNew, due: summary.dueNow });
  }
  return { checked: rows.length, sent, details };
}
