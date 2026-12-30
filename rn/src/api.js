// Wird RN client. Same REST API as the live web app.
// Auth: the web app uses an HttpOnly session cookie. React Native's fetch has no
// cookie jar, so this client sends `Authorization: Bearer <token>` instead.
// The API accepts that header as an additive alternative (cookie path untouched).
import { storeGet, storeSet, storeRemove, TOKEN_KEY } from './store';

const BASE = 'https://wird-iota-ten.vercel.app';

let TOKEN = null;
export function setToken(t) {
  TOKEN = t;
  if (t) storeSet(TOKEN_KEY, t);
  else storeRemove(TOKEN_KEY);
}
export function getToken() { return TOKEN; }

// Restores a saved session on start. The caller then checks it with GET /api/me.
export async function loadSavedToken() {
  const t = await storeGet(TOKEN_KEY);
  if (t) TOKEN = t;
  return t;
}

export async function api(path, opts = {}) {
  const res = await fetch(`${BASE}/api/${path}`, {
    method: opts.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'حصلت مشكلة، جرّب تاني');
    err.status = res.status;
    throw err;
  }
  if (data.token) setToken(data.token);
  return data;
}

export const signIn = (email, password) =>
  api('signin', { method: 'POST', body: { email, password } });
export const signUp = (name, email, password) =>
  api('signup', { method: 'POST', body: { name, email, password } });
export const getState = () => api('state');
export const signOut = () => api('signout', { method: 'POST' }).catch(() => {});

export const getNext = () => api('next?off=-120');
export const getSurahs = () => api('surahs');
export const createPlan = (surah, from, to, daily) =>
  api('plan', { method: 'POST', body: { surah, from, to, daily } });
export const gradeVerse = (verseId, grade, step) =>
  api('grade?off=-120', { method: 'POST', body: { verseId, grade, step } });

export const setReciter = (id) => api('reciter', { method: 'POST', body: { id } });

export const deleteAccount = (password) =>
  api('account/delete', { method: 'POST', body: { password } });
