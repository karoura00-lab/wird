// وِرد API — one serverless router. Sessions live in Postgres, every row is
// scoped to the signed-in user, and the engine decides what comes next.
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import {
  surahList, surah, surahShort, verse, basmala, reciter, schedule, buildNext, progressSummary, toAr,
} from '../lib/engine.js';
import {
  pushReady, publicKey, saveSubscription, dropSubscription, listSubscriptions,
  sendToUser, runDueReminders, todaySummary, reminderText,
} from '../lib/push.js';

const COOKIE = 'wird_session';
const MAX_AGE = 60 * 60 * 24 * 60;

function json(res, status, body) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}
const fail = (res, status, message, field) => json(res, status, { error: message, field: field || null });

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 30000) reject(new Error('too large')); });
    req.on('end', () => {
      if (!raw) return resolve({});
      try { resolve(JSON.parse(raw)); } catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

function cookies(header) {
  const out = {};
  (header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
const hashToken = (t) => crypto.createHash('sha256').update(t).digest('hex');

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => (err ? reject(err) : resolve(key.toString('hex'))));
  });
}
function safeEqual(a, b) {
  const ab = Buffer.from(String(a)); const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

async function currentUser(req) {
  const token = cookies(req.headers.cookie)[COOKIE];
  if (!token) return null;
  return one(
    `SELECT u.id, u.email, u.name FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = $1 AND s.expires_at > now()`, [hashToken(token)]);
}

const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/;

// The learner's own day, not the server's. The client sends its UTC offset in
// minutes (Date#getTimezoneOffset), so a session at 1am in Cairo belongs to
// that day in Cairo.
function dayStart(offsetMin, now = new Date()) {
  const off = Number.isFinite(offsetMin) ? offsetMin : 0;
  const shifted = new Date(now.getTime() - off * 60000);
  shifted.setUTCHours(0, 0, 0, 0);
  return new Date(shifted.getTime() + off * 60000);
}

async function loadPlan(userId) {
  return one(
    `SELECT id, surah, from_ayah, to_ayah, daily, created_at FROM plans
      WHERE user_id = $1 AND active = true ORDER BY id DESC LIMIT 1`, [userId]);
}

async function loadVerses(plan, start) {
  const rows = await q(
    `SELECT id, surah, ayah, g, introduced_at, strength::float, interval_days::float,
            due_at, reps, lapses, last_seen
       FROM verses WHERE plan_id = $1 ORDER BY ayah`, [plan.id]);
  rows.forEach((r) => {
    const intro = r.introduced_at ? new Date(r.introduced_at) : null;
    const seen = r.last_seen ? new Date(r.last_seen) : null;
    r.introduced_today = !!(intro && intro >= start);
    r.reviewed_today = !!(seen && seen >= start && intro && intro < start);
  });
  return rows;
}

function planCard(plan, rows) {
  return {
    id: plan.id,
    surah: plan.surah,
    surahName: surahShort(plan.surah),
    from: plan.from_ayah,
    to: plan.to_ayah,
    daily: plan.daily,
    total: rows.length,
    introduced: rows.filter((r) => r.introduced_at).length,
  };
}

export default async function handler(req, res) {
  const route = String(req.url || '').split('?')[0].replace(/^\/api\/?/, '').replace(/\/$/, '');
  const url = new URL(req.url, 'http://x');
  const method = req.method || 'GET';

  try {
    await ensureSchema();

    if (route === 'signup' && method === 'POST') {
      const b = await readBody(req);
      const email = String(b.email || '').trim().toLowerCase();
      const name = String(b.name || '').trim();
      const password = String(b.password || '');
      if (!EMAIL_RE.test(email)) return fail(res, 400, 'اكتب إيميل صحيح', 'email');
      if (name.length < 2) return fail(res, 400, 'اكتب اسمك', 'name');
      if (password.length < 8) return fail(res, 400, 'الباسورد لازم ٨ حروف على الأقل', 'password');
      if (await one('SELECT id FROM users WHERE email = $1', [email])) {
        return fail(res, 409, 'الإيميل ده متسجل قبل كده', 'email');
      }
      const salt = crypto.randomBytes(16).toString('hex');
      const user = await one(
        'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name',
        [email, name, `${salt}:${await hashPassword(password, salt)}`]);
      const token = crypto.randomBytes(32).toString('hex');
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + MAX_AGE * 1000)]);
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return json(res, 201, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    if (route === 'signin' && method === 'POST') {
      const b = await readBody(req);
      const email = String(b.email || '').trim().toLowerCase();
      const user = await one('SELECT id, email, name, password_hash FROM users WHERE email = $1', [email]);
      if (!user) return fail(res, 401, 'الإيميل أو الباسورد غلط');
      const [salt, stored] = String(user.password_hash).split(':');
      if (!safeEqual(await hashPassword(String(b.password || ''), salt), stored)) {
        return fail(res, 401, 'الإيميل أو الباسورد غلط');
      }
      const token = crypto.randomBytes(32).toString('hex');
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + MAX_AGE * 1000)]);
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    if (route === 'signout' && method === 'POST') {
      const token = cookies(req.headers.cookie)[COOKIE];
      if (token) await q('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }

    // The scheduler calls this with the shared secret; it is not user-scoped.
    if (route === 'push/run' && (method === 'POST' || method === 'GET')) {
      const secret = process.env.CRON_SECRET;
      const given = url.searchParams.get('key') || req.headers['x-cron-key'];
      if (secret && given !== secret) return fail(res, 401, 'no');
      if (!pushReady()) return fail(res, 500, 'VAPID مش مظبوط');
      return json(res, 200, await runDueReminders());
    }

    const user = await currentUser(req);
    if (!user) return fail(res, 401, 'لازم تسجل الدخول الأول');

    if (route === 'me' && method === 'GET') {
      return json(res, 200, { user: { id: Number(user.id), email: user.email, name: user.name } });
    }

    if (route === 'surahs' && method === 'GET') {
      return json(res, 200, { surahs: surahList(), reciter });
    }

    const off = Number(url.searchParams.get('off'));
    const start = dayStart(Number.isFinite(off) ? off : 0);

    if (route === 'state' && method === 'GET') {
      const plan = await loadPlan(user.id);
      if (!plan) return json(res, 200, { user: { id: Number(user.id), name: user.name }, plan: null, next: { kind: 'setup' } });
      const rows = await loadVerses(plan, start);
      return json(res, 200, {
        user: { id: Number(user.id), name: user.name },
        plan: planCard(plan, rows),
        next: buildNext({ plan, rows }),
        progress: progressSummary({ plan, rows }),
      });
    }

    if (route === 'next' && method === 'GET') {
      const plan = await loadPlan(user.id);
      if (!plan) return json(res, 200, { next: { kind: 'setup' } });
      const rows = await loadVerses(plan, start);
      const next = buildNext({ plan, rows });
      if (next.kind === 'new' && next.verse && !next.previous) {
        next.surahBasmala = basmala(plan.surah);
      }
      if (next.kind === 'new' && next.previous) next.previousBasmala = null;
      return json(res, 200, { next, plan: planCard(plan, rows) });
    }

    if (route === 'push/key' && method === 'GET') {
      return json(res, 200, { publicKey: publicKey(), ready: pushReady() });
    }

    if (route === 'push/state' && method === 'GET') {
      const subs = await listSubscriptions(user.id);
      const active = subs.find((x) => x.enabled);
      return json(res, 200, {
        subscribed: !!active,
        time: active ? active.reminder_time : null,
        tzOffset: active ? active.tz_offset : null,
        devices: subs.length,
      });
    }

    if (route === 'push/subscribe' && method === 'POST') {
      const b = await readBody(req);
      if (!pushReady()) return fail(res, 500, 'الإشعارات مش مظبوطة على السيرفر');
      try {
        await saveSubscription({
          userId: user.id,
          subscription: b.subscription,
          reminderTime: b.time,
          tzOffset: b.tzOffset,
        });
      } catch (e) {
        return fail(res, 400, e.message);
      }
      return json(res, 200, { ok: true });
    }

    if (route === 'push/unsubscribe' && method === 'POST') {
      const b = await readBody(req);
      await dropSubscription(user.id, b.endpoint);
      return json(res, 200, { ok: true });
    }

    if (route === 'push/test' && method === 'POST') {
      if (!pushReady()) return fail(res, 500, 'VAPID مش مظبوط');
      const summary = await todaySummary(user.id, Number(url.searchParams.get('off')));
      const payload = reminderText(summary) || { title: 'وِرد', body: 'التذكير شغال.', url: '/#/session' };
      const out = await sendToUser(user.id, payload);
      return json(res, 200, { ...out, payload });
    }

    // Everything the device needs to run a session without a connection: the
    // text of the current portion (from the stored dataset, never generated),
    // its audio URL, and where each verse stands.
    if (route === 'portion' && method === 'GET') {
      const plan = await loadPlan(user.id);
      if (!plan) return json(res, 200, { plan: null, verses: [] });
      const rows = await loadVerses(plan, start);
      return json(res, 200, {
        plan: planCard(plan, rows),
        savedAt: new Date().toISOString(),
        verses: rows.map((r) => {
          const v = verse(r.surah, r.ayah);
          return {
            id: Number(r.id), ayah: r.ayah, text: v.text, audio: v.audio,
            surah: r.surah, surahName: v.surahName,
            introduced: !!r.introduced_at,
            strength: Number(r.strength) || 0,
            interval_days: Number(r.interval_days) || 0,
            due_at: r.due_at ? new Date(r.due_at).toISOString() : null,
            last_seen: r.last_seen ? new Date(r.last_seen).toISOString() : null,
            reps: r.reps, lapses: r.lapses,
          };
        }),
      });
    }

    if (route === 'plan' && method === 'POST') {
      const b = await readBody(req);
      const s = surah(Number(b.surah));
      if (!s) return fail(res, 400, 'اختار سورة من القايمة', 'surah');
      const from = Math.max(1, Math.min(s.ayahCount, Number(b.from) || 1));
      const to = Math.max(from, Math.min(s.ayahCount, Number(b.to) || s.ayahCount));
      const daily = Math.max(1, Math.min(15, Number(b.daily) || 5));
      await q('UPDATE plans SET active = false WHERE user_id = $1 AND active = true', [user.id]);
      const plan = await one(
        `INSERT INTO plans (user_id, surah, from_ayah, to_ayah, daily) VALUES ($1,$2,$3,$4,$5)
         RETURNING id, surah, from_ayah, to_ayah, daily`, [user.id, s.n, from, to, daily]);
      for (let ayah = from; ayah <= to; ayah++) {
        const v = verse(s.n, ayah);
        await q(
          `INSERT INTO verses (plan_id, user_id, surah, ayah, g) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (plan_id, ayah) DO NOTHING`, [plan.id, user.id, s.n, ayah, v.g]);
      }
      return json(res, 200, { ok: true, plan: { id: Number(plan.id), surah: s.n, from, to, daily } });
    }

    if (route === 'grade' && method === 'POST') {
      const b = await readBody(req);
      const grade = ['solid', 'shaky', 'forgot'].includes(b.grade) ? b.grade : null;
      const step = ['hidden', 'connect'].includes(b.step) ? b.step : 'hidden';
      const row = await one(
        `SELECT id, surah, ayah, introduced_at, strength::float, interval_days::float, due_at,
                reps, lapses, last_seen
           FROM verses WHERE id = $1 AND user_id = $2`, [Number(b.verseId), user.id]);
      if (!row) return fail(res, 404, 'الآية مش موجودة');
      if (!grade) return fail(res, 400, 'اختار نتيجة الأول');

      const now = new Date();
      const next = schedule(row, grade, now);
      let strength = next.strength;
      let interval = next.interval_days;
      let dueAt = next.due_at;

      // Failing to connect the verse to the one before it means the pair is not
      // held yet, whatever the single verse scored.
      if (step === 'connect' && grade !== 'solid') {
        strength = Math.max(0.05, strength * 0.85);
        interval = Math.min(interval, 2);
        dueAt = new Date(now.getTime() + interval * 24 * 3600 * 1000);
      }

      await q(
        `UPDATE verses SET strength = $2, interval_days = $3, due_at = $4, reps = $5,
                lapses = $6, last_seen = $7,
                introduced_at = COALESCE(introduced_at, $7)
          WHERE id = $1`,
        [row.id, strength, interval, dueAt, next.reps, next.lapses, now]);
      await q('INSERT INTO grades (user_id, verse_id, step, grade) VALUES ($1,$2,$3,$4)',
        [user.id, row.id, step, grade]);

      const plan = await loadPlan(user.id);
      const rows = plan ? await loadVerses(plan, start) : [];
      return json(res, 200, {
        ok: true,
        verse: { ayah: row.ayah, strength: Math.round(strength * 100) },
        next: plan ? buildNext({ plan, rows }) : { kind: 'setup' },
      });
    }

    if (route === 'progress' && method === 'GET') {
      const plan = await loadPlan(user.id);
      if (!plan) return json(res, 200, { progress: null });
      const rows = await loadVerses(plan, start);
      return json(res, 200, { progress: progressSummary({ plan, rows }), plan: planCard(plan, rows) });
    }

    return fail(res, 404, 'مش موجود');
  } catch (err) {
    return fail(res, 500, 'حصلت مشكلة، جرّب تاني', String(err && err.message));
  }
}
