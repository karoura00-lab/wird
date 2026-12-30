// Same scoring as the web app's listen.js, so both agree on a number.
// This is an estimate from what the microphone heard, never a verdict.
const TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const NOT_ARABIC = /[^\u0621-\u064A\s]/g;

export function normArabic(input) {
  return String(input == null ? '' : input)
    .replace(TASHKEEL, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627')
    .replace(/\u0629/g, '\u0647')
    .replace(/\u0649/g, '\u064A')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u0626/g, '\u064A')
    .replace(/\u0621/g, '')
    .replace(NOT_ARABIC, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const words = (text) => normArabic(text).split(' ').filter(Boolean);

function lev(a, b) {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev = new Array(n + 1);
  let cur = new Array(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;
  for (let i = 1; i <= m; i += 1) {
    cur[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    const t = prev; prev = cur; cur = t;
  }
  return prev[n];
}

function near(a, b) {
  if (!a || !b) return false;
  const d = lev(a, b);
  if (d === 0) return true;
  const longest = Math.max(a.length, b.length);
  if (longest <= 3) return d <= 1;
  return d / longest <= 0.3;
}

export function scoreRecitation(refText, heardText) {
  const ref = words(refText);
  const heard = words(heardText);
  const m = ref.length;
  const n = heard.length;
  const GAP = -1;
  const score = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0));
  for (let i = 0; i <= m; i += 1) score[i][0] = i * GAP;
  for (let j = 0; j <= n; j += 1) score[0][j] = j * GAP;
  const step = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(''));

  for (let i = 1; i <= m; i += 1) {
    for (let j = 1; j <= n; j += 1) {
      const exact = ref[i - 1] === heard[j - 1];
      const close = exact ? 0 : near(ref[i - 1], heard[j - 1]) ? 1 : -1;
      const diag = score[i - 1][j - 1] + (exact ? 2 : close);
      const up = score[i - 1][j] + GAP;
      const left = score[i][j - 1] + GAP;
      if (diag >= up && diag >= left) { score[i][j] = diag; step[i][j] = 'd'; }
      else if (up >= left) { score[i][j] = up; step[i][j] = 'u'; }
      else { score[i][j] = left; step[i][j] = 'l'; }
    }
  }

  const items = new Array(m).fill(null).map((_, k) => ({ text: ref[k], state: 'miss' }));
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    const dir = i === 0 ? 'l' : j === 0 ? 'u' : step[i][j];
    if (dir === 'd') {
      const a = ref[i - 1];
      const b = heard[j - 1];
      items[i - 1] = { text: a, state: a === b ? 'ok' : near(a, b) ? 'near' : 'miss' };
      i -= 1; j -= 1;
    } else if (dir === 'u') {
      i -= 1;
    } else {
      j -= 1;
    }
  }

  const ok = items.filter((x) => x.state === 'ok').length;
  const close = items.filter((x) => x.state === 'near').length;
  const missed = items.filter((x) => x.state === 'miss').length;
  const percent = m ? Math.max(0, Math.min(100, Math.round(((ok + close * 0.6) / m) * 100))) : 0;
  return { percent, items, total: m, ok, close, missed, heard: n };
}

export const toAr = (n) => String(n == null ? '' : n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);

export function verdict(percent) {
  if (percent >= 85) return 'قريبة جدًا من النص';
  if (percent >= 50) return 'في حتت محتاجة إعادة';
  return 'لسه محتاجة تسميع تاني';
}
