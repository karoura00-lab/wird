// The memorisation engine for وِرد.
//
// The Quranic text is NOT written here and is never generated: every verse comes
// from data/quran.json, which is the Uthmani edition served by the AlQuran Cloud
// API (api.alquran.cloud, edition "quran-uthmani"), fetched once on 2026-12-30
// and stored as data. Audio is a known reciter's published recording
// (Mishary Alafasy, verse by verse, from the Islamic Network CDN). Nothing in
// this file composes, edits or synthesises a verse.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RECITER = { id: 'ar.alafasy', name: 'مشاري العفاسي' };
// القرّاء المتاحين على نفس المصدر (islamic.network). المجاني على العفاسي، وبلس بيختار.
export const RECITERS = [
  { id: 'ar.alafasy', name: 'مشاري العفاسي' },
  { id: 'ar.husary', name: 'محمود خليل الحصري' },
  { id: 'ar.minshawi', name: 'محمد صديق المنشاوي' },
  { id: 'ar.mahermuaiqly', name: 'ماهر المعيقلي' },
  { id: 'ar.shaatree', name: 'أبو بكر الشاطري' },
  { id: 'ar.hudhaify', name: 'علي الحذيفي' },
];
export const reciterById = (id) => RECITERS.find((r) => r.id === id) || RECITER;

let DATA = null;
function data() {
  if (!DATA) DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/quran.json'), 'utf8'));
  return DATA;
}

const DIACRITICS = /[\u064B-\u0652\u0670\u0653-\u0658\u06D6-\u06ED\u0640]/g;
const plain = (s) => s.replace(DIACRITICS, '').replace(/\u0671/g, 'ا').trim();

export function surahList() {
  return data().surahs.map((s) => ({
    n: s.n,
    name: plain(s.name).replace(/^سورة\s*/, ''),
    full: s.name,
    en: s.en,
    ayahCount: s.ayahCount,
    revelation: s.revelation,
  }));
}

export function surah(n) {
  return data().surahs.find((s) => s.n === Number(n)) || null;
}

export function verse(surahNumber, ayahNumber, reciterId) {
  const s = surah(surahNumber);
  if (!s) return null;
  const a = s.ayahs.find((x) => x.n === Number(ayahNumber));
  if (!a) return null;
  return {
    surah: s.n,
    surahName: plain(s.name).replace(/^سورة\s*/, ''),
    ayah: a.n,
    g: a.g,
    text: a.t,
    audio: `https://cdn.islamic.network/quran/audio/128/${reciterById(reciterId).id}/${a.g}.mp3`,
    juz: a.juz,
    page: a.page,
    sajda: a.sajda,
  };
}

export function surahShort(n) {
  const s = surah(n);
  return s ? plain(s.name).replace(/^سورة\s*/, '') : '';
}

export function basmala(surahNumber) {
  const s = surah(surahNumber);
  return s ? s.basmala : null;
}

export const reciter = RECITER;

// ---------------------------------------------------------------- scheduling
// Grades are the learner's own judgement after the text is revealed again:
//   solid  — she recited it without a stumble
//   shaky  — she got there but stumbled
//   forgot — she lost it
// Strength is a 0..1 memory estimate; the interval is how many days until the
// verse is due again. The numbers are a deliberate, conservative design choice,
// not a claim borrowed from a paper.
export function schedule(row, grade, now = new Date()) {
  const strength = Number(row.strength) || 0;
  const interval = Number(row.interval_days) || 0;
  const reps = (Number(row.reps) || 0) + 1;
  let nextStrength = strength;
  let nextInterval = interval;
  let lapses = Number(row.lapses) || 0;

  if (grade === 'solid') {
    nextStrength = Math.min(1, strength + (1 - strength) * 0.55);
    nextInterval = interval < 1 ? 2 : Math.min(120, Math.round(interval * 2.2));
  } else if (grade === 'shaky') {
    nextStrength = Math.max(0.1, strength * 0.78);
    nextInterval = 1;
  } else {
    nextStrength = Math.max(0.05, strength * 0.35);
    nextInterval = 1;
    lapses += 1;
  }

  const due = new Date(now.getTime() + nextInterval * 24 * 3600 * 1000);
  return {
    strength: nextStrength,
    interval_days: nextInterval,
    due_at: due,
    reps,
    lapses,
    last_seen: now,
  };
}

// Memory fades between visits. This is what "ثابت" means on the progress page:
// not the number stored at the last visit, but that number aged by the time since.
export function effectiveStrength(row, now = new Date()) {
  const strength = Number(row.strength) || 0;
  if (!row.last_seen) return strength;
  const days = (now.getTime() - new Date(row.last_seen).getTime()) / 86400000;
  const life = Math.max(3, Number(row.interval_days) || 3);
  const aged = strength * Math.pow(0.5, days / life);
  return Math.max(0, Math.min(1, aged));
}

export const SOLID_AT = 0.6;

// ---------------------------------------------------------------- the session
// What comes next is decided here, from the learner's own history: verses that
// have slipped come back first, then today's new portion, and only then rest.
export function buildNext({ plan, rows, now = new Date(), maxNew = 0, reciter = RECITER.id }) {
  if (!plan) return { kind: 'setup' };

  const introduced = rows.filter((r) => r.introduced_at);
  const due = introduced
    .filter((r) => r.due_at && new Date(r.due_at) <= now)
    .sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
  const reviewsToday = rows.filter(
    (r) => r.reviewed_today && r.introduced_at,
  ).length;

  if (due.length && reviewsToday < 12) {
    const row = due[0];
    return {
      kind: 'review',
      verseId: row.id,
      steps: ['hidden'],
      verse: verse(row.surah, row.ayah, reciter),
      dueCount: due.length,
      newToday: rows.filter((r) => r.introduced_today).length,
      daily: plan.daily,
    };
  }

  const doneToday = rows.filter((r) => r.introduced_today).length;
  // maxNew > 0 هو سقف الباقة المجانية على الآيات الجديدة في اليوم
  const cap = maxNew > 0 ? Math.min(plan.daily, maxNew) : plan.daily;
  if (doneToday < cap) {
    const nextRow = rows.find((r) => !r.introduced_at);
    if (nextRow) {
      const previous = rows.find((r) => r.introduced_at && r.ayah === nextRow.ayah - 1);
      const steps = ['listen', 'repeat', 'hidden'];
      if (previous) steps.push('connect');
      return {
        kind: 'new',
        verseId: nextRow.id,
        steps,
        verse: verse(nextRow.surah, nextRow.ayah, reciter),
        previous: previous ? verse(previous.surah, previous.ayah, reciter) : null,
        dueCount: due.length,
        newToday: doneToday,
        daily: plan.daily,
      };
    }
  }

  return {
    kind: 'done',
    dueCount: due.length,
    newToday: doneToday,
    daily: plan.daily,
  };
}

// ---------------------------------------------------------------- the progress
export const toAr = (n) => String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);

function count(n) {
  if (n === 1) return 'آية واحدة';
  if (n === 2) return 'آيتين';
  return n <= 10 ? `${toAr(n)} آيات` : `${toAr(n)} آية`;
}

export function progressSummary({ plan, rows, now = new Date() }) {
  if (!plan) return null;
  const s = surah(plan.surah);
  const name = s ? plain(s.name).replace(/^سورة\s*/, '') : '';
  const introduced = rows.filter((r) => r.introduced_at);
  const solid = introduced.filter((r) => effectiveStrength(r, now) >= SOLID_AT);
  const shaky = introduced.filter((r) => {
    const v = effectiveStrength(r, now);
    return v >= 0.25 && v < SOLID_AT;
  });
  const dueNow = introduced.filter((r) => r.due_at && new Date(r.due_at) <= now);
  const notYet = rows.filter((r) => !r.introduced_at);

  const lines = [];
  if (introduced.length) {
    lines.push(solid.length
      ? `معاك ${count(introduced.length)} من سورة ${name}، منهم ${solid.length === 1 ? 'واحدة' : count(solid.length)} ثابتة.`
      : `معاك ${count(introduced.length)} من سورة ${name}، ولسه مفيش آية ثابتة فيهم.`);
  } else {
    lines.push(`لسه هتبدأ سورة ${name}.`);
  }
  if (shaky.length) lines.push(`${count(shaky.length)} محتاجة تثبيت، وهنرجعها.`);
  if (dueNow.length) lines.push(`مستنية مراجعة النهاردة: ${count(dueNow.length)}.`);
  if (notYet.length) lines.push(`فاضل ${count(notYet.length)} لحد آخر الورد.`);

  return {
    plan: {
      id: plan.id,
      surah: plan.surah,
      surahName: name,
      from: plan.from_ayah,
      to: plan.to_ayah,
      daily: plan.daily,
    },
    introduced: introduced.length,
    solid: solid.length,
    shaky: shaky.length,
    dueNow: dueNow.length,
    remaining: notYet.length,
    total: rows.length,
    lines,
    verses: rows.map((r) => ({
      ayah: r.ayah,
      introduced: !!r.introduced_at,
      solid: effectiveStrength(r, now) >= SOLID_AT,
      due: !!(r.due_at && new Date(r.due_at) <= now),
      strength: Math.round(effectiveStrength(r, now) * 100),
    })),
  };
}
