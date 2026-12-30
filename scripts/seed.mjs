// Seed وِرد with a demo learner: a real portion under way (سورة الملك), some
// verses solid, some shaky, a few due for review today.
// Usage: DATABASE_URL=postgres://... node scripts/seed.mjs
import crypto from 'node:crypto';
import { q, one, ensureSchema } from '../lib/db.js';
import { verse } from '../lib/engine.js';

function hashPassword(password, salt) {
  return new Promise((res, rej) =>
    crypto.scrypt(password, salt, 64, (e, k) => (e ? rej(e) : res(k.toString('hex')))));
}

const EMAIL = 'demo@wird.app';
const PASS = 'wird12345';

export async function seed() {
  await ensureSchema();
  const salt = crypto.randomBytes(16).toString('hex');
  const pw = `${salt}:${await hashPassword(PASS, salt)}`;

  let user = await one('SELECT id FROM users WHERE email = $1', [EMAIL]);
  if (!user) {
    user = await one('INSERT INTO users (email, name, password_hash) VALUES ($1,$2,$3) RETURNING id',
      [EMAIL, 'فاطمة', pw]);
    console.log('created demo learner');
  } else {
    await q('DELETE FROM grades WHERE user_id = $1', [user.id]);
    await q('DELETE FROM verses WHERE user_id = $1', [user.id]);
    await q('DELETE FROM plans WHERE user_id = $1', [user.id]);
    console.log('reseeded demo learner');
  }

  const SURAH = 67; // الملك
  const FROM = 1;
  const TO = 30;
  const DAILY = 5;

  const plan = await one(
    `INSERT INTO plans (user_id, surah, from_ayah, to_ayah, daily) VALUES ($1,$2,$3,$4,$5)
     RETURNING id`, [user.id, SURAH, FROM, TO, DAILY]);

  const now = Date.now();
  const day = 86400000;

  // ayah -> how it stands: strength, days since last seen, days until due
  const state = [
    [1, 0.92, 3, 6],
    [2, 0.88, 3, 5],
    [3, 0.8, 2, 4],
    [4, 0.74, 2, 3],
    [5, 0.66, 1, 2],
    [6, 0.5, 1, 0],    // due today
    [7, 0.34, 2, 0],   // due today, shaky
    [8, 0.2, 4, 0],    // due today, nearly lost
  ];
  const byAyah = new Map(state.map(([a, s, seen, due]) => [a, { s, seen, due }]));

  for (let ayah = FROM; ayah <= TO; ayah++) {
    const v = verse(SURAH, ayah);
    const st = byAyah.get(ayah);
    const introduced = st ? new Date(now - st.seen * day) : null;
    await q(
      `INSERT INTO verses (plan_id, user_id, surah, ayah, g, introduced_at, strength,
                           interval_days, due_at, reps, lapses, last_seen)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
      [plan.id, user.id, SURAH, ayah, v.g, introduced,
        st ? st.s : 0,
        st ? Math.max(1, st.due || 1) : 0,
        st ? new Date(now + st.due * day) : null,
        st ? 3 + (ayah % 3) : 0,
        st ? (st.s < 0.4 ? 2 : 0) : 0,
        st ? new Date(now - st.seen * day) : null]);
  }

  console.log('seeded. sign in with demo@wird.app / wird12345');
  return { email: EMAIL, password: PASS };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  seed().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
}
