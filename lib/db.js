// Database access for وِرد. One pool per lambda instance, schema created once.
import postgres from 'postgres';

let client = null;

export function db() {
  if (client) return client;
  const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  if (!url) throw new Error('DATABASE_URL is not set');
  client = postgres(url, {
    max: 3,
    idle_timeout: 20,
    prepare: false, // Neon pooled connections use transaction mode
    ssl: /localhost|127\.0\.0\.1/.test(url) ? false : 'require',
    onnotice: () => {},
  });
  return client;
}

export async function q(text, params = []) {
  return db().unsafe(text, params);
}

export async function one(text, params = []) {
  const rows = await q(text, params);
  return rows[0] || null;
}

let migrated = false;
export async function ensureSchema() {
  if (migrated) return;
  await q(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      expires_at TIMESTAMPTZ NOT NULL
    );
    CREATE TABLE IF NOT EXISTS plans (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      surah INT NOT NULL,
      from_ayah INT NOT NULL,
      to_ayah INT NOT NULL,
      daily INT NOT NULL DEFAULT 5,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      active BOOLEAN NOT NULL DEFAULT true
    );
    CREATE TABLE IF NOT EXISTS verses (
      id BIGSERIAL PRIMARY KEY,
      plan_id BIGINT NOT NULL REFERENCES plans(id) ON DELETE CASCADE,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      surah INT NOT NULL,
      ayah INT NOT NULL,
      g INT NOT NULL,
      introduced_at TIMESTAMPTZ,
      strength REAL NOT NULL DEFAULT 0,
      interval_days REAL NOT NULL DEFAULT 0,
      due_at TIMESTAMPTZ,
      reps INT NOT NULL DEFAULT 0,
      lapses INT NOT NULL DEFAULT 0,
      last_seen TIMESTAMPTZ,
      UNIQUE (plan_id, ayah)
    );
    CREATE TABLE IF NOT EXISTS grades (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      verse_id BIGINT NOT NULL REFERENCES verses(id) ON DELETE CASCADE,
      step TEXT NOT NULL,
      grade TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now()
    );
    CREATE TABLE IF NOT EXISTS push_subs (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT UNIQUE NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      reminder_time TEXT NOT NULL DEFAULT '20:00',
      tz_offset INT NOT NULL DEFAULT 0,
      enabled BOOLEAN NOT NULL DEFAULT true,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      last_sent_at TIMESTAMPTZ
    );
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium BOOLEAN NOT NULL DEFAULT false;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS premium_since TIMESTAMPTZ;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS reciter TEXT NOT NULL DEFAULT 'ar.alafasy';
    CREATE TABLE IF NOT EXISTS plus_requests (
      id BIGSERIAL PRIMARY KEY,
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      email TEXT NOT NULL,
      amount INT NOT NULL,
      reference TEXT,
      receipt TEXT,
      status TEXT NOT NULL DEFAULT 'pending',
      note TEXT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      decided_at TIMESTAMPTZ
    );
    ALTER TABLE plus_requests ADD COLUMN IF NOT EXISTS sender_name TEXT;
    ALTER TABLE plus_requests ADD COLUMN IF NOT EXISTS sender_phone TEXT;
    CREATE TABLE IF NOT EXISTS usage_daily (
      user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      day DATE NOT NULL,
      kind TEXT NOT NULL,
      n INT NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, day, kind)
    );
    CREATE INDEX IF NOT EXISTS plus_requests_status ON plus_requests(status, created_at DESC);
    CREATE INDEX IF NOT EXISTS push_subs_user ON push_subs(user_id);
    CREATE INDEX IF NOT EXISTS verses_due ON verses(user_id, due_at);
    CREATE INDEX IF NOT EXISTS plans_user ON plans(user_id, active);
  `);
    await q(`
    ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;
    ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
    CREATE UNIQUE INDEX IF NOT EXISTS users_google_sub_key ON users (google_sub) WHERE google_sub IS NOT NULL;
  `);

  migrated = true;
}
