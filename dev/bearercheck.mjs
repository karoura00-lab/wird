// Regression check for the React Native app's login path.
// The RN client has no cookie jar, so it sends the session as a Bearer header.
// If this fails, the app cannot sign in — run it after any change to
// api/[...path].js, and before deploying the web app.
const BASE = process.env.WIRD_BASE || 'https://wird-iota-ten.vercel.app';
const email = `bearercheck${Date.now()}@wird.app`;
const password = 'TestPass12345';

const post = (path, body, token) => fetch(`${BASE}/api/${path}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify(body),
});

const out = [];
const check = (name, ok, extra = '') => { out.push([ok ? 'PASS' : 'FAIL', name, extra]); };

try {
  const su = await post('signup', { name: 'Bearer Check', email, password });
  const body = await su.json().catch(() => ({}));
  check('signup returns a token', su.status === 201 && typeof body.token === 'string' && body.token.length === 64, `status=${su.status}`);
  const token = body.token;

  const me = await fetch(`${BASE}/api/me`, { headers: { Authorization: `Bearer ${token}` } });
  check('GET /api/me accepts the Bearer token', me.status === 200, `status=${me.status}`);

  const bogus = await fetch(`${BASE}/api/me`, { headers: { Authorization: `Bearer ${'a'.repeat(64)}` } });
  check('a bogus token is rejected', bogus.status === 401, `status=${bogus.status}`);

  const cookie = await post('signin', { email, password });
  const setCookie = cookie.headers.get('set-cookie') || '';
  check('signin still sets the browser cookie', cookie.status === 200 && setCookie.includes('='), `status=${cookie.status}`);

  await post('account/delete', { password }, token);
} catch (e) {
  check('check ran', false, e.message);
}

for (const [state, name, extra] of out) console.log(state, '-', name, extra ? `(${extra})` : '');
const failed = out.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${out.length - failed}/${out.length} passed`);
process.exit(failed ? 1 : 0);
