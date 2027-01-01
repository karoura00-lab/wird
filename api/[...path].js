// وِرد API — one serverless router. Sessions live in Postgres, every row is
// scoped to the signed-in user, and the engine decides what comes next.
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { googleConfigured, authUrl, exchangeCode, redirectUri, GOOGLE_STATE_COOKIE } from '../lib/google.js';
import {
  surahList, surah, surahShort, verse, basmala, reciter, schedule, buildNext, progressSummary, toAr, RECITERS,
} from '../lib/engine.js';
import {
  pushReady, publicKey, saveSubscription, dropSubscription, listSubscriptions,
  sendToUser, runDueReminders, todaySummary, reminderText,
} from '../lib/push.js';
import {
  adminConfigured, checkPassword, isAdmin, adminCookieValue, ADMIN_COOKIE, COOKIE_ATTRS,
} from '../lib/admin.js';
import { PLUS, PLUS_FEATURES, localDay } from '../lib/plus.js';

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
  // Browsers use the HttpOnly cookie. The React Native app has no cookie jar,
  // so it sends the same session token as a Bearer header. Both resolve to the
  // same sessions row; the cookie path is untouched.
  const auth = String(req.headers.authorization || '');
  const bearer = /^Bearer\s+([A-Fa-f0-9]{64})$/.exec(auth.trim());
  const token = cookies(req.headers.cookie)[COOKIE] || (bearer ? bearer[1] : null);
  if (!token) return null;
  return one(
    `SELECT u.id, u.email, u.name, u.premium, u.premium_since, u.reciter
       FROM sessions s JOIN users u ON u.id = s.user_id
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


    // ------------------------------------------------- دخول موحّد من الـhub
    if (route === 'auth/sso' && method === 'GET') {
      const ssoToken = String(url.searchParams.get('t') || '');
      const nextPath = String(url.searchParams.get('next') || '/');
      if (!ssoToken) return fail(res, 400, 'التوكن ناقص');
      const hub = process.env.HUB_URL || 'https://karoura-apps.vercel.app';
      let info = null;
      try {
        const r = await fetch(`${hub}/api/sso/consume`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ t: ssoToken }),
        });
        if (r.ok) info = await r.json();
      } catch (e) {}
      if (!info || !info.email) return fail(res, 401, 'اللينك ده مش صالح — ادخل من صفحة الحساب تاني');
      const ssoEmail = String(info.email).toLowerCase();
      let ssoUser = await one('SELECT id, email, name FROM users WHERE lower(email) = $1', [ssoEmail]);
      if (!ssoUser) {
        ssoUser = await one(
          `INSERT INTO users (email, name, password_hash) VALUES ($1,$2,NULL)
           ON CONFLICT (email) DO UPDATE SET name = users.name
           RETURNING id, email, name`,
          [ssoEmail, String(info.name || ssoEmail.split('@')[0]).slice(0, 80)]
        );
      }
      const ssoSession = crypto.randomBytes(32).toString('hex');
      const ssoExpires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(ssoSession), ssoUser.id, ssoExpires]);
      res.setHeader('Set-Cookie',
        `${COOKIE}=${ssoSession}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      const safeNext = nextPath.startsWith('/') && !nextPath.startsWith('//') ? nextPath : '/';
      res.statusCode = 302;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Location', safeNext);
      return res.end();
    }


    // ------------------------------------------------- الدخول بحساب جوجل
    if (route === 'auth/google/start' && method === 'GET') {
      if (!googleConfigured()) return fail(res, 503, 'الدخول بجوجل مش مظبوط');
      const state = crypto.randomBytes(16).toString('hex');
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', `${GOOGLE_STATE_COOKIE}=${state}; Path=/; HttpOnly; SameSite=Lax; Max-Age=600${secure}`);
      res.statusCode = 302;
      res.setHeader('Location', authUrl(redirectUri(req), state));
      return res.end();
    }

    if (route === 'auth/google/callback' && method === 'GET') {
      if (!googleConfigured()) return fail(res, 503, 'الدخول بجوجل مش مظبوط');
      if (url.searchParams.get('error')) {
        res.statusCode = 302;
        res.setHeader('Location', '/?google=cancelled');
        return res.end();
      }
      const state = String(url.searchParams.get('state') || '');
      const saved = cookies(req.headers.cookie)[GOOGLE_STATE_COOKIE] || '';
      if (!state || state !== saved) return fail(res, 400, 'الطلب ده انتهت صلاحيته، جرّب تدخل تاني');
      const code = String(url.searchParams.get('code') || '');
      if (!code) return fail(res, 400, 'جوجل مارجّعش كود');
      let info;
      try {
        info = await exchangeCode(code, redirectUri(req));
      } catch {
        return fail(res, 502, 'جوجل مردّش، جرّب تاني');
      }
      if (!info.sub || !info.email || !info.emailVerified) return fail(res, 400, 'الإيميل ده مش متأكد عند جوجل');
      let user = await one('SELECT id, email, name FROM users WHERE google_sub = $1', [info.sub]);
      if (!user) {
        const byEmail = await one('SELECT id, email, name FROM users WHERE lower(email) = $1', [info.email]);
        if (byEmail) {
          await q('UPDATE users SET google_sub = $1 WHERE id = $2', [info.sub, byEmail.id]);
          user = byEmail;
        } else {
          user = await one(
            `INSERT INTO users (email, name, password_hash, google_sub) VALUES ($1,$2,NULL,$3)
             ON CONFLICT (email) DO UPDATE SET google_sub = EXCLUDED.google_sub
             RETURNING id, email, name`,
            [info.email, info.name || info.email.split('@')[0], info.sub]
          );
        }
      }
      const token = crypto.randomBytes(32).toString('hex');
      const expires = new Date(Date.now() + MAX_AGE * 1000);
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, expires]);
      const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
      res.setHeader('Set-Cookie', [
        `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${secure}`,
        `${GOOGLE_STATE_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`,
      ]);
      res.statusCode = 302;
      res.setHeader('Location', '/#/dashboard');
      return res.end();
    }


    // ------------------------------------------------------------------ أدمن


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
        'INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id, email, name, premium, reciter',
        [email, name, `${salt}:${await hashPassword(password, salt)}`]);
      const token = crypto.randomBytes(32).toString('hex');
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + MAX_AGE * 1000)]);
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return json(res, 201, { token, user: { id: Number(user.id), email: user.email, name: user.name, premium: !!user.premium, reciter: user.reciter || 'ar.alafasy' } });
    }

    if (route === 'signin' && method === 'POST') {
      const b = await readBody(req);
      const email = String(b.email || '').trim().toLowerCase();
      const user = await one('SELECT id, email, name, password_hash, premium, reciter FROM users WHERE email = $1', [email]);
      if (!user) return fail(res, 401, 'الإيميل أو الباسورد غلط');
      if (!user.password_hash) return fail(res, 401, 'الإيميل ده متسجل بجوجل — ادخل بجوجل');
      const [salt, stored] = String(user.password_hash).split(':');
      if (!safeEqual(await hashPassword(String(b.password || ''), salt), stored)) {
        return fail(res, 401, 'الإيميل أو الباسورد غلط');
      }
      const token = crypto.randomBytes(32).toString('hex');
      await q('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES ($1,$2,$3)',
        [hashToken(token), user.id, new Date(Date.now() + MAX_AGE * 1000)]);
      res.setHeader('Set-Cookie', `${COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${MAX_AGE}${process.env.NODE_ENV === 'production' ? '; Secure' : ''}`);
      return json(res, 200, {
        token,
        user: {
          id: Number(user.id), email: user.email, name: user.name,
          premium: !!user.premium, reciter: user.reciter || 'ar.alafasy',
        },
      });
    }

    if (route === 'signout' && method === 'POST') {
      const auth = String(req.headers.authorization || '');
      const bearer = /^Bearer\s+([A-Fa-f0-9]{64})$/.exec(auth.trim());
      const token = cookies(req.headers.cookie)[COOKIE] || (bearer ? bearer[1] : null);
      if (token) await q('DELETE FROM sessions WHERE token_hash = $1', [hashToken(token)]);
      res.setHeader('Set-Cookie', `${COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }

    // The scheduler calls this with the shared secret; it is not user-scoped.
    if (route === 'push/run' && (method === 'POST' || method === 'GET')) {
      const secret = process.env.CRON_SECRET;
      const given = url.searchParams.get('key') || req.headers['x-cron-key'];
      const fromVercelCron = req.headers['x-vercel-cron'] !== undefined;
      if (secret && given !== secret && !fromVercelCron) return fail(res, 401, 'no');
      if (!pushReady()) return fail(res, 500, 'VAPID مش مظبوط');
      const windowMinutes = Number(url.searchParams.get('window') || 0);
      return json(res, 200, await runDueReminders(new Date(), Number.isFinite(windowMinutes) ? windowMinutes : 0));
    }

    // ------------------------------------------------------------------ admin
    if (route === 'admin/login' && method === 'POST') {
      const b = await readBody(req);
      if (!adminConfigured()) return fail(res, 503, 'صفحة الأدمن مش مظبوطة');
      if (!checkPassword(b.password)) return fail(res, 401, 'الباسورد غلط');
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=${adminCookieValue()}; ${COOKIE_ATTRS}`);
      return json(res, 200, { ok: true });
    }

    if (route === 'admin/logout' && method === 'POST') {
      res.setHeader('Set-Cookie', `${ADMIN_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
      return json(res, 200, { ok: true });
    }

    if (route === 'admin/users' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const term = String(url.searchParams.get('q') || '').trim();
      const sortKey = String(url.searchParams.get('sort') || 'created_at');
      const dir = String(url.searchParams.get('dir') || 'desc') === 'asc' ? 'ASC' : 'DESC';
      const sortable = {
        email: 'u.email',
        created_at: 'u.created_at',
        last_activity: 'last_activity',
        verses_done: 'verses_done',
        grades_count: 'grades_count',
      };
      const orderBy = sortable[sortKey] || 'u.created_at';

      const rows = await q(
        `SELECT u.id, u.email, u.name, u.created_at,
                (SELECT max(g.created_at) FROM grades g WHERE g.user_id = u.id) AS last_activity,
                (SELECT max(s.created_at) FROM sessions s WHERE s.user_id = u.id) AS last_login,
                (SELECT count(*) FROM verses v WHERE v.user_id = u.id AND v.introduced_at IS NOT NULL)::int AS verses_done,
                (SELECT count(*) FROM grades g WHERE g.user_id = u.id)::int AS grades_count,
                (SELECT p.surah FROM plans p WHERE p.user_id = u.id AND p.active = true ORDER BY p.id DESC LIMIT 1) AS surah
           FROM users u
          WHERE ($1 = '' OR u.email ILIKE '%' || $1 || '%' OR u.name ILIKE '%' || $1 || '%')
          ORDER BY ${orderBy} ${dir} NULLS LAST
          LIMIT 500`, [term]);

      const totals = await one(
        `SELECT (SELECT count(*) FROM users)::int AS users,
                (SELECT count(DISTINCT g.user_id) FROM grades g WHERE g.created_at > now() - interval '7 days')::int AS active7,
                (SELECT count(*) FROM plans WHERE active = true)::int AS plans`);

      return json(res, 200, {
        totals,
        users: rows.map((r) => ({
          id: Number(r.id),
          email: r.email,
          name: r.name,
          created_at: r.created_at,
          last_login: r.last_login,
          last_activity: r.last_activity,
          verses_done: r.verses_done,
          grades_count: r.grades_count,
          surah: r.surah ? surahShort(r.surah) : null,
        })),
      });
    }

    const user = await currentUser(req);
    // مسارات الأدمن ليها حارسها الخاص (كوكي الأدمن)، مش جلسة المستخدم
    if (!user && !route.startsWith('admin/')) return fail(res, 401, 'لازم تسجل الدخول الأول');

    if (route === 'me' && method === 'GET') {
      return json(res, 200, {
        user: {
          id: Number(user.id), email: user.email, name: user.name,
          premium: !!user.premium, reciter: user.reciter || 'ar.alafasy',
        },
      });
    }

    if (route === 'surahs' && method === 'GET') {
      return json(res, 200, { surahs: surahList(), reciter, reciters: RECITERS });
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
        next: buildNext({ plan, rows, maxNew: user.premium ? 0 : PLUS.freeNewVerses, reciter: user.reciter || undefined }),
        progress: progressSummary({ plan, rows }),
      });
    }

    if (route === 'next' && method === 'GET') {
      const plan = await loadPlan(user.id);
      if (!plan) return json(res, 200, { next: { kind: 'setup' } });
      const rows = await loadVerses(plan, start);
      const next = buildNext({ plan, rows, maxNew: user.premium ? 0 : PLUS.freeNewVerses, reciter: user.reciter || undefined });
      if (next.kind === 'new' && next.verse && !next.previous) {
        next.surahBasmala = basmala(plan.surah);
      }
      if (next.kind === 'new' && next.previous) next.previousBasmala = null;
      return json(res, 200, { next, plan: planCard(plan, rows) });
    }

    if (route === 'reciter' && method === 'POST') {
      if (!user.premium) return fail(res, 402, 'اختيار القارئ في وِرد بلس', 'plus');
      const b = await readBody(req);
      const id = String(b.id || '');
      if (!RECITERS.some((r) => r.id === id)) return fail(res, 400, 'قارئ غير معروف');
      await q('UPDATE users SET reciter = $2 WHERE id = $1', [user.id, id]);
      return json(res, 200, { ok: true, reciter: id });
    }

    // تحليل مفصّل: لكل آية حالتها، وسجل الالتزام آخر ٣٠ يوم. لبلس بس.
    if (route === 'progress/detail' && method === 'GET') {
      if (!user.premium) return fail(res, 402, 'تحليل التقدم المفصّل في وِرد بلس', 'plus');
      const plan = await loadPlan(user.id);
      if (!plan) return json(res, 200, { verses: [], days: [] });
      const rows = await loadVerses(plan, start);
      const days = await q(
        `SELECT to_char(g.created_at::date, 'YYYY-MM-DD') AS day,
                count(*)::int AS n,
                count(*) FILTER (WHERE g.grade = 'solid')::int AS solid,
                count(*) FILTER (WHERE g.grade = 'shaky')::int AS shaky,
                count(*) FILTER (WHERE g.grade = 'forgot')::int AS forgot
           FROM grades g WHERE g.user_id = $1 AND g.created_at > now() - interval '30 days'
          GROUP BY 1 ORDER BY 1 DESC`, [user.id]);
      return json(res, 200, {
        verses: rows.map((r) => ({
          ayah: r.ayah,
          introduced: !!r.introduced_at,
          strength: Math.round(Number(r.strength || 0) * 100),
          dueAt: r.due_at,
          reps: Number(r.reps || 0),
          lapses: Number(r.lapses || 0),
          lastSeen: r.last_seen,
        })),
        days,
      });
    }

    // ------------------------------------------------------------- وِرد بلس
    if (route === 'plus/state' && method === 'GET') {
      const off = Number(url.searchParams.get('off'));
      const day = localDay(Number.isFinite(off) ? off : 0);
      const listens = await one(
        'SELECT n FROM usage_daily WHERE user_id = $1 AND day = $2 AND kind = $3',
        [user.id, day, 'listen']);
      const pending = await one(
        `SELECT id, status, created_at AS "createdAt", amount, reference FROM plus_requests
          WHERE user_id = $1 ORDER BY id DESC LIMIT 1`, [user.id]);
      return json(res, 200, {
        premium: !!user.premium,
        premiumSince: user.premium_since,
        price: PLUS.price,
        payUrl: PLUS.payUrl,
        payHandle: PLUS.payHandle,
        features: PLUS_FEATURES,
        freeListens: PLUS.freeListens,
        freeNewVerses: PLUS.freeNewVerses,
        listensToday: listens ? Number(listens.n) : 0,
        listensLeft: user.premium ? null : Math.max(0, PLUS.freeListens - (listens ? Number(listens.n) : 0)),
        pending: pending || null,
        reciter: user.reciter || 'ar.alafasy',
      });
    }

    if (route === 'plus/request' && method === 'POST') {
      if (user.premium) return fail(res, 409, 'حسابك بلس بالفعل');
      const b = await readBody(req);
      const reference = String(b.reference || '').trim().slice(0, 120);
      const senderName = String(b.senderName || '').trim().slice(0, 80);
      const senderPhone = String(b.senderPhone || '').replace(/[^0-9+]/g, '').slice(0, 20);
      if (senderName.length < 3) return fail(res, 400, 'اكتب الاسم اللي حوّلت بيه', 'senderName');
      if (senderPhone.replace(/\D/g, '').length < 8) return fail(res, 400, 'اكتب رقم الموبايل اللي حوّلت منه', 'senderPhone');
      const receipt = typeof b.receipt === 'string' ? b.receipt : '';
      if (!reference && !receipt) return fail(res, 400, 'اكتب رقم العملية أو ارفع صورة الإيصال');
      if (receipt && !/^data:image\/(png|jpeg|jpg|webp);base64,/.test(receipt)) {
        return fail(res, 400, 'الصورة لازم تكون صورة إيصال');
      }
      if (receipt.length > 900000) return fail(res, 413, 'الصورة كبيرة — صوّرها تاني بجودة أقل');
      const already = await one(
        `SELECT id FROM plus_requests WHERE user_id = $1 AND status = 'pending'`, [user.id]);
      if (already) return fail(res, 409, 'عندك طلب مستني التفعيل بالفعل');
      const row = await one(
        `INSERT INTO plus_requests (user_id, email, amount, reference, receipt, sender_name, sender_phone)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, created_at`,
        [user.id, user.email, PLUS.price, reference || null, receipt || null, senderName, senderPhone]);
      return json(res, 201, { ok: true, request: { id: Number(row.id), status: 'pending', createdAt: row.created_at } });
    }

    // كل تسميع بالتقييم التلقائي بيتحسب هنا: ٣ في اليوم مجانًا، وبلا حد في بلس.
    if (route === 'listen/start' && method === 'POST') {
      if (user.premium) return json(res, 200, { ok: true, premium: true, left: null });
      const b = await readBody(req);
      const off = Number(b.off);
      const day = localDay(Number.isFinite(off) ? off : 0);
      const row = await one(
        `INSERT INTO usage_daily (user_id, day, kind, n) VALUES ($1,$2,'listen',1)
         ON CONFLICT (user_id, day, kind) DO UPDATE SET n = usage_daily.n + 1
         RETURNING n`, [user.id, day]);
      const used = Number(row.n);
      if (used > PLUS.freeListens) {
        return json(res, 402, {
          error: 'خلصت مرات «سمّع» المجانية النهاردة',
          plus: true, used, limit: PLUS.freeListens,
        });
      }
      return json(res, 200, { ok: true, premium: false, used, left: PLUS.freeListens - used });
    }

    if (route === 'admin/plus' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const status = ['pending', 'active', 'rejected', 'all'].includes(String(url.searchParams.get('status')))
        ? String(url.searchParams.get('status')) : 'pending';
      const rows = await q(
        `SELECT p.id, p.email, p.amount, p.reference, p.receipt, p.status, p.created_at, p.decided_at,
                p.sender_name, p.sender_phone,
                u.premium, u.premium_since
           FROM plus_requests p JOIN users u ON u.id = p.user_id
          ${status === 'all' ? '' : 'WHERE p.status = $1'}
          ORDER BY p.created_at DESC LIMIT 200`, status === 'all' ? [] : [status]);
      return json(res, 200, {
        requests: rows.map((r) => ({
          id: Number(r.id), email: r.email, amount: Number(r.amount),
          reference: r.reference, receipt: r.receipt ? 'yes' : null,
          senderName: r.sender_name, senderPhone: r.sender_phone,
          status: r.status, createdAt: r.created_at, decidedAt: r.decided_at,
          premium: !!r.premium,
        })),
      });
    }

    if (route === 'admin/plus/receipt' && method === 'GET') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const id = Number(url.searchParams.get('id'));
      const row = await one('SELECT receipt FROM plus_requests WHERE id = $1', [id]);
      if (!row || !row.receipt) return fail(res, 404, 'مفيش صورة');
      const m = /^data:(image\/[a-z]+);base64,(.*)$/.exec(row.receipt);
      if (!m) return fail(res, 404, 'صورة غير صالحة');
      res.statusCode = 200;
      res.setHeader('Content-Type', m[1]);
      res.setHeader('Cache-Control', 'no-store');
      return res.end(Buffer.from(m[2], 'base64'));
    }

    if (route === 'admin/plus/decide' && method === 'POST') {
      if (!isAdmin(req.headers.cookie)) return fail(res, 401, 'ادخل بكلمة السر الأول');
      const b = await readBody(req);
      const id = Number(b.id);
      const action = b.action === 'activate' ? 'activate' : b.action === 'reject' ? 'reject' : null;
      if (!id || !action) return fail(res, 400, 'طلب غير مكتمل');
      const row = await one('SELECT id, user_id, status FROM plus_requests WHERE id = $1', [id]);
      if (!row) return fail(res, 404, 'الطلب مش موجود');
      if (action === 'activate') {
        await q('UPDATE users SET premium = true, premium_since = COALESCE(premium_since, now()) WHERE id = $1', [row.user_id]);
        await q(`UPDATE plus_requests SET status = 'active', decided_at = now() WHERE id = $1`, [id]);
      } else {
        await q(`UPDATE plus_requests SET status = 'rejected', decided_at = now() WHERE id = $1`, [id]);
      }
      const user = await one('SELECT premium FROM users WHERE id = $1', [row.user_id]);
      return json(res, 200, { ok: true, id, status: action === 'activate' ? 'active' : 'rejected', premium: !!user.premium });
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
          const v = verse(r.surah, r.ayah, user.reciter || undefined);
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
        next: plan ? buildNext({ plan, rows, maxNew: user.premium ? 0 : PLUS.freeNewVerses, reciter: user.reciter || undefined }) : { kind: 'setup' },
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
