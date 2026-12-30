// وِرد — the frontend. No Quranic text is produced here: every verse the screen
// shows arrives from the server, which reads it from data/quran.json.
import { mountListen } from '/listen.js';

const view = document.getElementById('view');
const nav = document.getElementById('nav');
const player = document.getElementById('player');

const OFF = new Date().getTimezoneOffset();
let ME = null;
let SURAHS = null;
let SESSION = null;
let INSTALL = null;

const toAr = (n) => String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);
const verses = (n) => {
  const k = Number(n);
  if (k === 1) return 'آية واحدة';
  if (k === 2) return 'آيتين';
  return k <= 10 ? `${toAr(k)} آيات` : `${toAr(k)} آية`;
};

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

async function api(path, opts = {}) {
  const res = await fetch(`/api/${path}${path.includes('?') ? '&' : '?'}off=${OFF}`, {
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    ...opts,
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || 'حصلت مشكلة');
    err.status = res.status;
    err.field = data.field;
    throw err;
  }
  return data;
}


// ------------------------------------------------------------------ offline
// The device keeps the current portion (text + audio URL + state) and any grade
// it could not send. A session run without a connection is recorded locally and
// replayed to the server in order once the connection is back.
const LOCAL = {
  portion() {
    try { return JSON.parse(localStorage.getItem('wird:portion') || 'null'); } catch { return null; }
  },
  savePortion(p) {
    try { localStorage.setItem('wird:portion', JSON.stringify(p)); } catch {}
  },
  outbox() {
    try { return JSON.parse(localStorage.getItem('wird:outbox') || '[]'); } catch { return []; }
  },
  queue(item) {
    const o = LOCAL.outbox();
    o.push(item);
    try { localStorage.setItem('wird:outbox', JSON.stringify(o)); } catch {}
  },
  clearOutbox() { try { localStorage.removeItem('wird:outbox'); } catch {} },
};

const online = () => (typeof navigator.onLine === 'boolean' ? navigator.onLine : true);

function localSchedule(v, grade, now = new Date()) {
  const strength = Number(v.strength) || 0;
  const interval = Number(v.interval_days) || 0;
  let s = strength;
  let i = interval;
  let lapses = Number(v.lapses) || 0;
  if (grade === 'solid') {
    s = Math.min(1, strength + (1 - strength) * 0.55);
    i = interval < 1 ? 2 : Math.min(120, Math.round(interval * 2.2));
  } else if (grade === 'shaky') {
    s = Math.max(0.1, strength * 0.78);
    i = 1;
  } else {
    s = Math.max(0.05, strength * 0.35);
    i = 1;
    lapses += 1;
  }
  return {
    strength: s,
    interval_days: i,
    due_at: new Date(now.getTime() + i * 86400000).toISOString(),
    last_seen: now.toISOString(),
    reps: (Number(v.reps) || 0) + 1,
    lapses,
    introduced: true,
  };
}

const localStart = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

function localVerse(v) {
  return { surah: v.surah, surahName: v.surahName, ayah: v.ayah, text: v.text, audio: v.audio };
}

function localNext(portion) {
  if (!portion || !portion.plan) return { kind: 'setup' };
  const start = localStart();
  const verses = portion.verses || [];
  const introduced = verses.filter((v) => v.introduced);
  const due = introduced
    .filter((v) => v.due_at && new Date(v.due_at) <= new Date())
    .sort((a, b) => new Date(a.due_at) - new Date(b.due_at));
  const reviewedToday = introduced.filter((v) => v.last_seen && new Date(v.last_seen) >= start).length;

  if (due.length && reviewedToday < 12) {
    return {
      kind: 'review', verseId: due[0].id, steps: ['hidden'],
      verse: localVerse(due[0]), dueCount: due.length,
      newToday: verses.filter((v) => v.introduced && v.last_seen && new Date(v.last_seen) >= start).length,
      daily: portion.plan.daily, offline: true,
    };
  }
  const doneToday = introduced.filter((v) => v.last_seen && new Date(v.last_seen) >= start).length;
  if (doneToday < portion.plan.daily) {
    const nextV = verses.find((v) => !v.introduced);
    if (nextV) {
      const prev = verses.find((v) => v.introduced && v.ayah === nextV.ayah - 1);
      const steps = ['listen', 'repeat', 'hidden'];
      if (prev) steps.push('connect');
      return {
        kind: 'new', verseId: nextV.id, steps, verse: localVerse(nextV),
        previous: prev ? localVerse(prev) : null, dueCount: due.length,
        newToday: doneToday, daily: portion.plan.daily, offline: true,
      };
    }
  }
  return { kind: 'done', dueCount: due.length, newToday: doneToday, daily: portion.plan.daily, offline: true };
}

function localProgress(portion) {
  if (!portion || !portion.plan) return null;
  const verses = portion.verses || [];
  const introduced = verses.filter((v) => v.introduced);
  const solid = introduced.filter((v) => (Number(v.strength) || 0) >= 0.6);
  const shaky = introduced.filter((v) => {
    const s = Number(v.strength) || 0;
    return s >= 0.25 && s < 0.6;
  });
  const due = introduced.filter((v) => v.due_at && new Date(v.due_at) <= new Date());
  const remaining = verses.filter((v) => !v.introduced);
  const lines = [];
  if (introduced.length) {
    lines.push(solid.length
      ? `معاك ${verses3(introduced.length)} من سورة ${portion.plan.surahName}، منهم ${solid.length === 1 ? 'واحدة' : verses3(solid.length)} ثابتة.`
      : `معاك ${verses3(introduced.length)} من سورة ${portion.plan.surahName}، ولسه مفيش آية ثابتة فيهم.`);
  } else {
    lines.push(`لسه هتبدأ سورة ${portion.plan.surahName}.`);
  }
  if (shaky.length) lines.push(`${verses3(shaky.length)} محتاجة تثبيت، وهنرجعها.`);
  if (due.length) lines.push(`مستنية مراجعة النهاردة: ${verses3(due.length)}.`);
  if (remaining.length) lines.push(`فاضل ${verses3(remaining.length)} لحد آخر الورد.`);
  return {
    plan: portion.plan,
    introduced: introduced.length,
    solid: solid.length,
    shaky: shaky.length,
    dueNow: due.length,
    remaining: remaining.length,
    total: verses.length,
    lines,
    verses: verses.map((v) => ({
      ayah: v.ayah,
      introduced: !!v.introduced,
      solid: (Number(v.strength) || 0) >= 0.6,
      due: !!(v.due_at && new Date(v.due_at) <= new Date()),
      strength: Math.round((Number(v.strength) || 0) * 100),
    })),
  };
}

const verses3 = (n) => {
  const k = Number(n);
  if (k === 1) return 'آية واحدة';
  if (k === 2) return 'آيتين';
  return k <= 10 ? `${toAr(k)} آيات` : `${toAr(k)} آية`;
};

async function refreshPortion() {
  if (!online()) return LOCAL.portion();
  try {
    const p = await api('portion');
    if (p && Array.isArray(p.verses)) LOCAL.savePortion(p);
    return p;
  } catch { return LOCAL.portion(); }
}

async function flushOutbox() {
  const items = LOCAL.outbox();
  if (!items.length || !online()) return false;
  let sent = 0;
  for (const it of items) {
    try {
      await api('grade', { method: 'POST', body: { verseId: it.verseId, grade: it.grade, step: it.step } });
      sent += 1;
    } catch (e) {
      if (!e.status) return false; // still offline: keep the rest
    }
  }
  LOCAL.clearOutbox();
  await refreshPortion();
  return sent > 0;
}

// Sending a grade: straight through when there is a connection, otherwise kept
// on the device and applied to the local copy so the session can carry on.
async function sendGrade(verseId, grade, step) {
  if (online()) {
    try {
      return await api('grade', { method: 'POST', body: { verseId, grade, step } });
    } catch (e) {
      if (e.status) throw e;
    }
  }
  const portion = LOCAL.portion();
  if (portion) {
    const v = (portion.verses || []).find((x) => x.id === verseId);
    if (v) {
      Object.assign(v, localSchedule(v, grade, new Date()));
      LOCAL.savePortion(portion);
    }
  }
  LOCAL.queue({ verseId, grade, step, at: new Date().toISOString() });
  return { ok: true, queued: true, next: localNext(portion) };
}

function offlineNote() {
  const pending = LOCAL.outbox().length;
  return `<div class="note offlineNote">
      إنت مش متصل. تقدر تسمّع وتراجع من غير نت، وكل حاجة تعملها بتتسجل على جهازك وتتزامن أول ما النت يرجع${pending ? ` (${toAr(pending)} ${pending === 1 ? 'خطوة' : 'خطوات'} مستنية)` : ''}.
    </div>`;
}



// ------------------------------------------------------------------ sharing
const SHARE_TEXT = 'وِرد — تحفيظ على مهلك. كل يوم شوية، مش كله مرة واحدة.\nhttps://wird-iota-ten.vercel.app';

function flash(message) {
  let el = document.querySelector('#toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.className = 'toast';
    document.body.appendChild(el);
  }
  el.textContent = message;
  el.classList.add('show');
  clearTimeout(window.__toastT);
  window.__toastT = setTimeout(() => el.classList.remove('show'), 2600);
}

async function shareApp() {
  if (navigator.share) {
    try {
      await navigator.share({ title: 'وِرد', text: SHARE_TEXT });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return; // she closed the sheet
    }
  }
  try {
    await navigator.clipboard.writeText(SHARE_TEXT);
    flash('اتنسخ');
  } catch (e) {
    flash('اللينك: wird-iota-ten.vercel.app');
  }
}

// ------------------------------------------------------------------ reminders
// A daily reminder at the hour she picks. The browser's own push service does
// the waking, so it works with the app closed; the server only sends when the
// day's wird is still not done.
const PUSH_ON = () => 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;

function urlB64ToUint8Array(base64) {
  const pad = '='.repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function reminderCard() {
  if (!PUSH_ON()) {
    return `<div class="card tight"><b>تذكير يومي</b>
      <p class="small muted">المتصفح ده مش بيدعم الإشعارات. على أندرويد كروم بيفتح التطبيق من غير نت، وبعد تثبيته بيشتغل التذكير.</p></div>`;
  }
  let state = { subscribed: false, time: null };
  try { state = await api('push/state'); } catch {}
  const permission = Notification.permission;
  return `<div class="card" id="reminderCard">
      <div class="between"><b>تذكير يومي</b><span class="small muted">${state.subscribed ? 'شغال' : 'متوقف'}</span></div>
      <p class="small muted">إشعار على الموبايل في الوقت اللي تختاره، وبيجيلك بس لو ورد النهاردة لسه ما اتعملش.</p>
      <label for="reminderTime">وقت التذكير</label>
      <input type="time" id="reminderTime" value="${state.time || '20:00'}">
      <p class="err" id="reminderErr"></p>
      ${permission === 'denied' ? '<p class="small muted">الإشعارات مقفولة من إعدادات المتصفح. افتح إعدادات الموقع واسمح بالإشعارات.</p>' : ''}
      <button class="btn" id="reminderSave">${state.subscribed ? 'حدّث الوقت' : 'شغّل التذكير'}</button>
      ${state.subscribed ? '<button class="btn ghost" id="reminderTest">ابعت إشعار دلوقتي للتجربة</button><button class="btn ghost" id="reminderStop">وقّف التذكير</button>' : ''}
    </div>`;
}

function wireReminder() {
  const card = view.querySelector('#reminderCard');
  if (!card) return;
  const err = card.querySelector('#reminderErr');
  const save = card.querySelector('#reminderSave');
  if (save) {
    save.addEventListener('click', async () => {
      err.textContent = '';
      save.disabled = true;
      try {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') {
          err.textContent = 'لازم تسمح بالإشعارات من المتصفح الأول.';
          save.disabled = false;
          return;
        }
        const reg = await navigator.serviceWorker.ready;
        const keyOut = await api('push/key');
        if (!keyOut.publicKey) throw new Error('الإشعارات مش مظبوطة على السيرفر');
        let sub = await reg.pushManager.getSubscription();
        if (!sub) {
          sub = await reg.pushManager.subscribe({
            userVisibleOnly: true,
            applicationServerKey: urlB64ToUint8Array(keyOut.publicKey),
          });
        }
        await api('push/subscribe', {
          method: 'POST',
          body: {
            subscription: sub.toJSON(),
            time: card.querySelector('#reminderTime').value,
            tzOffset: OFF,
          },
        });
        renderHome();
      } catch (e) {
        err.textContent = e.message || 'حصلت مشكلة، جرّب تاني.';
        save.disabled = false;
      }
    });
  }
  const test = card.querySelector('#reminderTest');
  if (test) {
    test.addEventListener('click', async () => {
      err.textContent = '';
      test.disabled = true;
      try {
        const out = await api('push/test', { method: 'POST' });
        err.textContent = out.sent ? 'اتبعت. لو مش ظاهر، اتأكد من إعدادات الإشعارات على الموبايل.' : 'الإشعار ما اتبعتش، جرّب تقفل التذكير وتشغله تاني.';
      } catch (e) {
        err.textContent = e.message;
      }
      test.disabled = false;
    });
  }
  const stop = card.querySelector('#reminderStop');
  if (stop) {
    stop.addEventListener('click', async () => {
      stop.disabled = true;
      try {
        const reg = await navigator.serviceWorker.ready;
        const sub = await reg.pushManager.getSubscription();
        if (sub) {
          await api('push/unsubscribe', { method: 'POST', body: { endpoint: sub.endpoint } });
          await sub.unsubscribe();
        } else {
          await api('push/unsubscribe', { method: 'POST', body: {} });
        }
      } catch (e) { /* fall through to re-render */ }
      renderHome();
    });
  }
}

function setNav() {
  if (!ME) {
    nav.innerHTML = `<a class="btn ghost small" href="#/signin">دخول</a>`;
    return;
  }
  nav.innerHTML = `
    <a class="btn ghost small" href="#/">وردي</a>
    <a class="btn ghost small" href="#/progress">تقدّمي</a>
    <a class="btn ghost small${ME && ME.premium ? ' goldish' : ''}" href="#/plus">${ME && ME.premium ? 'بلس ✓' : 'بلس'}</a>
    ${INSTALL ? '<button class="btn ghost small" id="install" type="button">تثبيت</button>' : ''}
    <button class="btn ghost small" id="logout" type="button">خروج</button>`;
  const inst = nav.querySelector('#install');
  if (inst) {
    inst.addEventListener('click', async () => {
      if (!INSTALL) return;
      INSTALL.prompt();
      const choice = await INSTALL.userChoice.catch(() => null);
      INSTALL = null;
      setNav();
      return choice;
    });
  }
  const out = nav.querySelector('#logout');
  if (out) {
    out.addEventListener('click', async () => {
      out.disabled = true;
      try { await api('signout', { method: 'POST' }); } catch (e) { /* the cookie is cleared either way */ }
      ME = null;
      SESSION = null;
      try { localStorage.removeItem('wird:me'); } catch {}
      if (location.hash === '#/signin') render();
      else go('#/signin');
    });
  }
}

function go(hash) {
  if (location.hash === hash) render();
  else location.hash = hash;
}

// ------------------------------------------------------------------ audio
let currentAudio = null;
function playVerse(url, btn) {
  if (!url) return;
  if (currentAudio && !currentAudio.paused) {
    currentAudio.pause();
    document.querySelectorAll('.audioBtn.playing').forEach((b) => b.classList.remove('playing'));
  }
  currentAudio = new Audio(url);
  currentAudio.play().then(() => {
    if (btn) btn.classList.add('playing');
  }).catch(() => {
    if (btn) btn.classList.remove('playing');
  });
  currentAudio.onended = () => { if (btn) btn.classList.remove('playing'); };
}

function audioButton(verse, label = 'اسمع التلاوة') {
  return `<button class="audioBtn" data-audio="${esc(verse.audio)}">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
        <path d="M4 10v4h3l4 3V7L7 10H4z" fill="currentColor"/>
        <path d="M15 9.5a3.5 3.5 0 0 1 0 5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>
      </svg>
      ${esc(label)}</button>`;
}

function wireAudio(root) {
  root.querySelectorAll('[data-audio]').forEach((btn) => {
    btn.addEventListener('click', () => playVerse(btn.dataset.audio, btn));
  });
}

// ------------------------------------------------------------------ views
let LISTEN_CLEANUP = null;
function stopListening() {
  if (typeof LISTEN_CLEANUP === 'function') {
    try { LISTEN_CLEANUP(); } catch (e) {}
  }
  LISTEN_CLEANUP = null;
}

async function render() {
  stopListening();
  const raw = (location.hash || '#/').replace('#', '') || '/';
  const route = raw.split('?')[0];
  const params = new URLSearchParams(raw.split('?')[1] || '');
  if (route === '/signin') return renderAuth('signin');
  if (route === '/signup') return renderAuth('signup');
  // استرجاع الباسورد لازم يشتغل قبل تسجيل الدخول
  if (route === '/forgot') return renderForgot();
  if (route === '/reset') return renderReset(params.get('t') || '');
  if (!ME) return renderAuth('signin');
  if (route === '/setup') return renderSetup();
  if (route === '/session') return renderSessionRoute();
  if (route === '/progress') return renderProgress();
  if (route === '/plus') return renderPlus();
  if (route === '/settings') return renderSettings();

  return renderHome();
}

function renderAuth(mode) {
  ME = null;
  setNav();
  const signup = mode === 'signup';
  view.innerHTML = `
    <h1>${signup ? 'حساب جديد' : 'دخول'}</h1>
    <p class="muted">${signup
      ? 'اسم وإيميل وباسورد، وتبدأ من سورتك.'
      : 'ادخل وكمّل وِردك من المكان اللي وقفت فيه.'}</p>
    <form class="card" id="authForm">
      ${signup ? `<label for="name">اسمك</label><input id="name" autocomplete="name" required>` : ''}
      <label for="email">الإيميل</label>
      <input id="email" type="email" autocomplete="email" required>
      <label for="password">الباسورد</label>
      <input id="password" type="password" autocomplete="${signup ? 'new-password' : 'current-password'}" required>
      <p class="err" id="err"></p>
      <button class="btn" type="submit">${signup ? 'اعمل الحساب' : 'ادخل'}</button>
    </form>
    <p class="small muted">
      ${signup ? 'عندك حساب؟ <a href="#/signin">ادخل</a>' : 'ما عندكش حساب؟ <a href="#/signup">اعمل حساب</a>'}
    </p>
    ${signup ? '' : `<p class="small"><a href="#/forgot" id="forgotLink">نسيت الباسورد؟</a></p>
    <div class="card tight small muted">
      <b>للتجربة:</b> demo@wird.app / wird12345
    </div>`}`;

  view.querySelector('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = view.querySelector('#err');
    err.textContent = '';
    const body = {
      email: view.querySelector('#email').value.trim(),
      password: view.querySelector('#password').value,
    };
    if (signup) body.name = view.querySelector('#name').value.trim();
    try {
      const out = await api(signup ? 'signup' : 'signin', { method: 'POST', body });
      ME = out.user;
      try { localStorage.setItem('wird:me', JSON.stringify(ME)); } catch {}
      setNav();
      go('#/');
    } catch (ex) {
      err.textContent = ex.message;
    }
  });
}

async function renderHome() {
  view.innerHTML = '<div class="loading">لحظة…</div>';
  let state;
  if (online()) {
    try {
      state = await api('state');
    } catch (ex) {
      if (ex.status === 401) { ME = null; setNav(); return renderAuth('signin'); }
      const portion = LOCAL.portion();
      state = { user: ME, plan: portion ? portion.plan : null, next: localNext(portion), progress: localProgress(portion) };
    }
  } else {
    const portion = LOCAL.portion();
    state = { user: ME, plan: portion ? portion.plan : null, next: localNext(portion), progress: localProgress(portion) };
  }
  ME = state.user;
  setNav();
  if (online()) refreshPortion();

  if (!state.plan) {
    view.innerHTML = `
      ${online() ? '' : offlineNote()}
      <h1>أهلاً ${esc(ME.name)}</h1>
      <p>اختار سورة والجزء اللي عايز تحفظه، ووِرد صغير كل يوم. آية آية، على مهلك.</p>
      ${online() ? '<a class="btn" href="#/setup">اختار وِردك</a>' : ''}
      <div class="note">الطريقة: تسمع الآية، تردّدها، تخبّيها وتقولها من غير ما تشوف، وبعدين توصّلها بالآية اللي قبلها. اللي يتلخبط يرجع تاني، واللي يثبت يبعد.</div>`;
    return;
  }

  const p = state.progress;
  const n = state.next;
  const plan = state.plan;
  const todayLine = n.kind === 'done'
    ? 'خلصت وِرد النهاردة.'
    : n.kind === 'review'
      ? `عندك ${verses(n.dueCount)} مستنية مراجعة.`
      : `ورد النهاردة: ${verses(Math.min(plan.daily, plan.total - plan.introduced))} جديدة من سورة ${esc(plan.surahName)}${n.dueCount ? `، و${verses(n.dueCount)} للمراجعة` : ''}.`;

  view.innerHTML = `
    ${online() ? '' : offlineNote()}
    <h1>أهلاً ${esc(ME.name)}</h1>
    <div class="card">
      <div class="between">
        <b>سورة ${esc(plan.surahName)}</b>
        <span class="muted small">${toAr(plan.from)}–${toAr(plan.to)}</span>
      </div>
      <p>${todayLine}</p>
      ${n.kind === 'done'
        ? `<a class="btn ghost" href="#/progress">شوف اللي ثابت معاك</a>
           <a class="btn" href="#/session">كمّل شوية كمان</a>`
        : `<a class="btn" href="#/session">${n.kind === 'review' ? 'ابدأ المراجعة' : 'ابدأ وِرد النهاردة'}</a>`}
    </div>
    ${p ? `<div class="card">
      <h2 style="margin-top:0">اللي معاك لحد دلوقتي</h2>
      ${p.lines.map((l) => `<div class="line"><span class="dot"></span><span>${esc(l)}</span></div>`).join('')}
      <a class="btn ghost small" href="#/progress" style="margin-top:10px">التفاصيل</a>
    </div>` : ''}
    <button class="btn gold" id="shareBtn" type="button">
      <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" style="margin-inline-end:6px">
        <path d="M12 15V4m0 0L8.5 7.5M12 4l3.5 3.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
        <path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>
      </svg>
      شارك وِرد مع حد
    </button>
    <div id="reminderSlot"></div>
    <p class="small muted"><a href="#/setup">غيّر السورة أو الورد</a> · <a href="#/settings">الإعدادات</a></p>`;
  const shareBtn = view.querySelector('#shareBtn');
  if (shareBtn) shareBtn.addEventListener('click', shareApp);
  if (online()) {
    reminderCard()
      .then((html) => {
        const slot = view.querySelector('#reminderSlot');
        if (slot && html) { slot.outerHTML = html; wireReminder(); }
      })
      .catch((e) => console.error('reminder card failed', e));
  }
}

async function renderSetup() {
  view.innerHTML = '<div class="loading">لحظة…</div>';
  if (!online()) {
    view.innerHTML = `<h1>وِردك</h1>${offlineNote()}<p class="muted">تغيير الورد محتاج نت. الورد الحالي شغال من غير نت.</p><a class="btn ghost" href="#/">رجوع</a>`;
    return;
  }
  if (!SURAHS) {
    try { SURAHS = (await api('surahs')).surahs; } catch { SURAHS = null; }
  }
  if (!SURAHS) {
    view.innerHTML = `<h1>وِردك</h1>${offlineNote()}<a class="btn ghost" href="#/">رجوع</a>`;
    return;
  }
  const current = Number(sessionStorage.getItem('wird:surah')) || 67;
  const s = SURAHS.find((x) => x.n === current) || SURAHS[0];

  view.innerHTML = `
    <h1>وِردك</h1>
    <p class="muted">اختار السورة والجزء، وقد إيه تحفظ في اليوم.</p>
    <form class="card" id="planForm">
      <label for="surah">السورة</label>
      <select id="surah">
        ${SURAHS.map((x) => `<option value="${x.n}" ${x.n === current ? 'selected' : ''}>${x.n}. ${esc(x.name)} — ${x.ayahCount} آية</option>`).join('')}
      </select>

      <div class="row" style="gap:12px;margin-top:6px">
        <div style="flex:1">
          <label for="from">من آية</label>
          <input id="from" type="number" min="1" max="${s.ayahCount}" value="1">
        </div>
        <div style="flex:1">
          <label for="to">لآية</label>
          <input id="to" type="number" min="1" max="${s.ayahCount}" value="${s.ayahCount}">
        </div>
      </div>

      <label for="daily">كل يوم</label>
      <select id="daily">
        <option value="3">٣ آيات</option>
        <option value="5" selected>٥ آيات</option>
        <option value="7">٧ آيات</option>
        <option value="10">١٠ آيات</option>
      </select>

      <p class="err" id="err"></p>
      <button class="btn" type="submit">ابدأ</button>
    </form>`;

  const surahSel = view.querySelector('#surah');
  const fromEl = view.querySelector('#from');
  const toEl = view.querySelector('#to');
  surahSel.addEventListener('change', () => {
    const cur = SURAHS.find((x) => x.n === Number(surahSel.value));
    sessionStorage.setItem('wird:surah', String(cur.n));
    fromEl.value = 1;
    toEl.value = cur.ayahCount;
    fromEl.max = cur.ayahCount;
    toEl.max = cur.ayahCount;
  });

  view.querySelector('#planForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = view.querySelector('#err');
    err.textContent = '';
    try {
      await api('plan', {
        method: 'POST',
        body: {
          surah: Number(surahSel.value),
          from: Number(fromEl.value),
          to: Number(toEl.value),
          daily: Number(view.querySelector('#daily').value),
        },
      });
      go('#/');
    } catch (ex) {
      err.textContent = ex.message;
    }
  });
}

// ------------------------------------------------------------------ session
async function renderSessionRoute() {
  view.innerHTML = '<div class="loading">لحظة…</div>';
  let out = null;
  if (online()) {
    try {
      out = await api('next');
    } catch (ex) {
      if (ex.status === 401) { ME = null; return renderAuth('signin'); }
    }
  }
  if (!out) {
    const portion = LOCAL.portion();
    if (!portion) {
      view.innerHTML = `<div class="card">${online() ? 'حصلت مشكلة، جرّب تاني.' : 'افتح وِرد مرة وإنت متصل الأول، وبعد كده هيشتغل من غير نت.'}</div><a class="btn ghost" href="#/">رجوع</a>`;
      return;
    }
    out = { next: localNext(portion), plan: portion.plan };
  }
  if (out.next.kind === 'setup') return go('#/setup');
  SESSION = { next: out.next, plan: out.plan, step: 0, revealed: false };
  drawSession();
}

function sessionHeader() {
  const n = SESSION.next;
  const steps = n.steps || [];
  const dots = steps.map((_, i) => `<span class="stepDot ${i < SESSION.step ? 'done' : i === SESSION.step ? 'now' : ''}"></span>`).join('');
  const label = (n.kind === 'review' ? 'مراجعة' : 'آية جديدة') + (n.offline ? ' · من غير نت' : '');
  return `<div class="sessionBar">
      <span>${label} · آية ${toAr(n.verse.ayah)}</span>
      <span class="steps">${dots}</span>
    </div>`;
}

function verseBlock(v, { veiled = false, small = false, label = '' } = {}) {
  return `<div class="ayahCard">
      <div class="ayahLabel">${esc(label || `سورة ${v.surahName} · آية ${toAr(v.ayah)}`)}</div>
      <div class="veil ${veiled ? '' : 'open'}" id="veil">
        <div class="ayah ${small ? 'smallish' : ''}">${esc(v.text)}</div>
        ${veiled ? '<span class="veilTag">مخبّية — قولها من حفظك</span>' : ''}
      </div>
    </div>`;
}

function drawSession() {
  const n = SESSION.next;
  if (n.kind === 'done') return drawDone();

  const step = n.steps[SESSION.step];
  const v = n.verse;

  if (step === 'listen' || step === 'repeat') {
    const isListen = step === 'listen';
    view.innerHTML = `
      ${sessionHeader()}
      <div class="stepTitle">${isListen ? '١. اسمع الآية' : '٢. ردّدها بصوتك'}</div>
      <p class="stepHint">${isListen
        ? 'اسمع التلاوة مرة أو مرتين، وعينك على الآية.'
        : 'شغّل التلاوة وردّد وراها لحد ما تبقى سهلة على لسانك.'}</p>
      ${verseBlock(v)}
      ${audioButton(v)}
      <div class="reciter">تلاوة ${esc('مشاري العفاسي')}</div>
      <div class="card tight" style="margin-top:16px">
        <button class="btn" id="nextStep">${isListen ? 'سمعت، كمّل' : 'ردّدتها، كمّل'}</button>
      </div>`;
    wireAudio(view);
    view.querySelector('#nextStep').addEventListener('click', () => {
      SESSION.step += 1;
      SESSION.revealed = false;
      drawSession();
    });
    return;
  }

  if (step === 'hidden') {
    view.innerHTML = `
      ${sessionHeader()}
      <div class="stepTitle">٣. خبّيها وقولها</div>
      <p class="stepHint">الآية مخبّية. قولها من حفظك، وبعدين اضغط تشوفها وتقارن.</p>
      ${verseBlock(v, { veiled: !SESSION.revealed })}
      ${SESSION.revealed ? '' : `<div class="card tight">
        <div class="listenRow">
          <button class="btn" id="reveal">خلصت، ورّيني</button>
          <div id="listenZone" class="listenZone"></div>
        </div>
        <p class="listenNote">«سمّع» = التطبيق يسمعك، يقدّر قربك من نص الآية، ويحفظ التقييم. وتقدر تغيّره.</p>
      </div>`}
      <div id="gradeZone">${SESSION.revealed ? gradeBlock(v, 'hidden') : ''}</div>`;
    wireAudio(view);
    const rv = view.querySelector('#reveal');
    if (rv) rv.addEventListener('click', () => { SESSION.revealed = true; drawSession(); });
    wireGrades(v, 'hidden');
    wireListen(v, 'hidden');
    return;
  }

  // connect: the verse with the one before it
  view.innerHTML = `
    ${sessionHeader()}
    <div class="stepTitle">٤. وصّلها باللي قبلها</div>
    <p class="stepHint">قول الآية اللي قبلها وبعدها على بعض، من غير ما تشوف.</p>
    ${n.previous ? verseBlock(n.previous, { veiled: !SESSION.revealed, small: true }) : ''}
    ${verseBlock(v, { veiled: !SESSION.revealed, small: true })}
    ${SESSION.revealed ? '' : `<div class="card tight"><button class="btn" id="reveal">خلصت، ورّيني</button></div>`}
    ${SESSION.revealed ? gradeBlock(v, 'connect') : ''}`;
  wireAudio(view);
  const rv = view.querySelector('#reveal');
  if (rv) rv.addEventListener('click', () => { SESSION.revealed = true; drawSession(); });
  wireGrades(v, 'connect');
}

// «سمّع»: يفتح الميكروفون، يقارن اللي اتسمع بنص الآية، ويعرض النتيجة كلمة بكلمة.
// التقييم نفسه بيفضل بإيد المستخدم — التطبيق مابيغيّرش تقييم الآية لوحده.
function wireListen(v, step) {
  const zone = view.querySelector('#listenZone');
  if (!zone) return;
  LISTEN_CLEANUP = mountListen({
    root: zone,
    text: v.text,
    beforeStart: async () => {
      if (ME && ME.premium) return { blocked: false };
      const out = await api('listen/start', { method: 'POST', body: { off: OFF } });
      if (out && out.ok) {
        if (typeof out.left === 'number') TOAST(`فاضل لك ${toAr(out.left)} مرات «سمّع» النهاردة`);
        return { blocked: false };
      }
      return { blocked: true, message: 'خلصت مرات «سمّع» المجانية النهاردة. في بلس بلا حد.' };
    },
    onHeard: (res) => {
      SESSION.revealed = true;
      if (!res) { drawSession(); return; } // مفيش تعرّف على الكلام: نعرض الآية للمقارنة بالإيد
      const veil = view.querySelector('#veil');
      if (veil) {
        veil.classList.add('open');
        const tag = veil.querySelector('.veilTag');
        if (tag) tag.remove();
      }
      const rv = view.querySelector('#reveal');
      if (rv) rv.style.display = 'none';
      LISTEN_CLEANUP = null;
      autoGrade(v, step, res);
    },
  });
}

// التطبيق بيحسب التقييم من النسبة ويحفظه بنفسه، بنفس منطق المراجعة.
// التلات أزرار بتفضل ظاهرة: لو التقدير غلط، ضغطة واحدة تغيّره وهو اللي يتحفظ.
const GRADE_LABEL = { solid: 'جبتها', shaky: 'اتلخبطت شوية', forgot: 'نسيتها' };
let AUTOG = null;

function advanceSession(out) {
  AUTOG = null;
  SESSION = { ...SESSION, next: out.next, step: 0, revealed: false };
  drawSession();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

async function autoGrade(v, step, res) {
  const percent = res.percent;
  const guess = percent >= 85 ? 'solid' : percent >= 50 ? 'shaky' : 'forgot';
  const gz = view.querySelector('#gradeZone');
  if (!gz) return;
  gz.innerHTML = `<p class="autoLine" id="autoLine">بسجّل النتيجة…</p>`
    + gradeBlock(v, step)
    + `<div class="card tight" style="margin-top:10px"><button class="btn ghost" id="keepGoing">كمّل</button></div>`;
  wireGrades(v, step);
  const verseId = SESSION.next.verseId;
  try {
    const out = await sendGrade(verseId, guess, step);
    AUTOG = { verseId, grade: guess, out, step };
    const line = view.querySelector('#autoLine');
    if (line) {
      line.innerHTML = `اتحفظت: <b>${GRADE_LABEL[guess]}</b> (${toAr(percent)}٪). لو التقدير مش مظبوط، اختار الصح من تحت.`;
      line.classList.add('saved');
    }
    const keep = view.querySelector('#keepGoing');
    if (keep) keep.addEventListener('click', () => advanceSession(out));
  } catch (ex) {
    AUTOG = null;
    const line = view.querySelector('#autoLine');
    if (line) {
      line.innerHTML = `مقدرتش أحفظ التقييم (${esc(ex.message)}). اختار النتيجة بإيدك من تحت.`;
      line.classList.add('failed');
    }
  }
}

function gradeBlock(v, step) {
  return `<div class="grades" data-step="${step}">
      <button class="grade" data-grade="solid"><b>جبتها</b><small>من غير تعثّر</small></button>
      <button class="grade" data-grade="shaky"><b>اتلخبطت شوية</b><small>وصلتلها بصعوبة</small></button>
      <button class="grade" data-grade="forgot"><b>نسيتها</b><small>هرجعها بكرة</small></button>
    </div>`;
}

function wireGrades(v, step) {
  view.querySelectorAll('.grade').forEach((btn) => {
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      const pick = btn.dataset.grade;
      // نفس تقييم التطبيق: مفيش داعي نبعته تاني، بنكمّل على طول
      if (AUTOG && AUTOG.verseId === SESSION.next.verseId && AUTOG.grade === pick && AUTOG.out) {
        advanceSession(AUTOG.out);
        return;
      }
      try {
        const out = await sendGrade(SESSION.next.verseId, pick, step);
        advanceSession(out);
      } catch (ex) {
        btn.disabled = false;
        alert(ex.message);
      }
    });
  });
}

function drawDone() {
  const n = SESSION.next;
  view.innerHTML = `
    <div class="card" style="text-align:center">
      <div class="stepTitle" style="margin-top:4px">خلص وِرد النهاردة</div>
      <p class="muted">${n.newToday ? `حفظت ${verses(n.newToday)} النهاردة` : 'مفيش آيات جديدة النهاردة'}${n.dueCount ? `، وفاضل ${verses(n.dueCount)} مستنية مراجعة` : ''}.</p>
      <a class="btn" href="#/progress">شوف اللي ثابت معاك</a>
      <a class="btn ghost" href="#/">رجوع</a>
    </div>`;
}

// ------------------------------------------------------------------ progress
// ------------------------------------------------------------- وِرد بلس
let PLUS_STATE = null;

function featureRows(features) {
  return features.map((f) => `<tr>
      <td>${esc(f.title)}</td>
      <td class="freeCol">${esc(f.free)}</td>
      <td class="plusCol">${esc(f.plus)}</td>
    </tr>`).join('');
}

async function renderPlus() {
  view.innerHTML = `<div class="loading">لحظة…</div>`;
  let st;
  try {
    st = await api(`plus/state?off=${OFF}`);
  } catch (ex) {
    view.innerHTML = `<div class="card"><p>${esc(ex.message)}</p><a class="btn ghost" href="#/">رجوع</a></div>`;
    return;
  }
  PLUS_STATE = st;

  if (st.premium) {
    let reciters = [];
    try { reciters = (await api('surahs')).reciters || []; } catch (e) { reciters = []; }
    view.innerHTML = `
      <h1>وِرد بلس ✓</h1>
      <p class="muted">حسابك مفتوح على كل حاجة${st.premiumSince ? ` من ${new Date(st.premiumSince).toLocaleDateString('ar-EG')}` : ''}. جزاك الله خير.</p>
      <div class="card">
        ${st.features.map((f) => `<div class="plusRow"><b>${esc(f.title)}</b><span>${esc(f.plus)}</span></div>`).join('')}
      </div>
      ${reciters.length ? `<div class="card">
        <b>القارئ</b>
        <p class="small muted">بيتغير في كل التلاوات اللي بعد كده.</p>
        <div class="reciterGrid">
          ${reciters.map((r) => `<button class="reciter ${r.id === st.reciter ? 'on' : ''}" data-rec="${esc(r.id)}">${esc(r.name)}</button>`).join('')}
        </div>
        <p class="small" id="recNote"></p>
      </div>` : ''}
      <a class="btn ghost" href="#/">رجوع للورد</a>`;
    view.querySelectorAll('[data-rec]').forEach((b) => b.addEventListener('click', async () => {
      const note = view.querySelector('#recNote');
      b.disabled = true;
      try {
        await api('reciter', { method: 'POST', body: { id: b.dataset.rec } });
        view.querySelectorAll('.reciter').forEach((x) => x.classList.remove('on'));
        b.classList.add('on');
        ME = { ...ME, reciter: b.dataset.rec };
        if (note) note.textContent = 'اتحفظ.';
      } catch (ex) {
        if (note) note.textContent = ex.message;
      }
      b.disabled = false;
    }));
    return;
  }

  const pending = st.pending && st.pending.status === 'pending' ? st.pending : null;
  view.innerHTML = `
    <h1>وِرد بلس</h1>
    <p class="muted">دفعة واحدة، مش اشتراك شهري. بتفتح كل اللي تحت، وبتفضل معاك.</p>

    <div class="priceCard">
      <div class="priceNum">${toAr(st.price)} <small>جنيه</small></div>
      <div class="priceNote">دفعة واحدة · بتتفعّل بعد مراجعة التحويل</div>
    </div>

    <div class="card tight">
      <table class="plusTable">
        <thead><tr><th></th><th>مجاني</th><th>بلس</th></tr></thead>
        <tbody>${featureRows(st.features)}</tbody>
      </table>
    </div>

    ${pending ? `
      <div class="card pendingCard">
        <b>طلبك وصل ومستني التفعيل.</b>
        <p>المرجع: ${esc(pending.reference || 'صورة إيصال')} · ${new Date(pending.createdAt).toLocaleString('ar-EG')}</p>
        <p class="small muted">الطلب بيتفعّل بإيد بعد مراجعة التحويل — مش تلقائي.</p>
      </div>` : `
      <div class="card">
        <h2>١. حوّل ${toAr(st.price)} جنيه على InstaPay</h2>
        <p class="small">${esc(st.payHandle)}</p>
        <a class="btn gold" id="payBtn" href="${esc(st.payUrl)}" target="_blank" rel="noopener">ادفع بـInstaPay</a>
        <p class="small muted">بيفتح صفحة الدفع في تاب جديد. بعد ما تخلص، ارجع هنا واكتب رقم العملية.</p>

        <h2 style="margin-top:22px">٢. اكتب رقم عملية التحويل أو ارفع صورة الإيصال</h2>
        <label for="refInput">رقم العملية</label>
        <input id="refInput" placeholder="مثال: 123456789" autocomplete="off">
        <label for="receiptInput">أو صورة الإيصال</label>
        <input id="receiptInput" type="file" accept="image/*">
        <p class="small muted" id="receiptNote"></p>
        <p class="err" id="plusErr"></p>
        <button class="btn" id="sendPlus" type="button">أرسل الطلب</button>
        <p class="small muted">الطلب بيروح للإدارة وتفعيله بيحصل بإيد بعد مراجعة التحويل. مش بيتأكد لوحده.</p>
      </div>`}

    <a class="btn ghost" href="#/">رجوع</a>`;

  const file = view.querySelector('#receiptInput');
  let receiptData = '';
  if (file) {
    file.addEventListener('change', async () => {
      const note = view.querySelector('#receiptNote');
      const f = file.files && file.files[0];
      receiptData = '';
      if (!f) { if (note) note.textContent = ''; return; }
      try {
        receiptData = await shrinkImage(f);
        if (note) note.textContent = `اتظبطت: ${Math.round(receiptData.length / 1024)} كيلوبايت`;
      } catch (e) {
        if (note) note.textContent = 'مش قادر أقرا الصورة دي. جرّب صورة تانية.';
      }
    });
  }

  const send = view.querySelector('#sendPlus');
  if (send) {
    send.addEventListener('click', async () => {
      const err = view.querySelector('#plusErr');
      const reference = (view.querySelector('#refInput').value || '').trim();
      if (!reference && !receiptData) {
        err.textContent = 'اكتب رقم العملية أو ارفع صورة الإيصال.';
        return;
      }
      send.disabled = true;
      err.textContent = '';
      try {
        await api('plus/request', { method: 'POST', body: { reference, receipt: receiptData } });
        await renderPlus();
      } catch (ex) {
        err.textContent = ex.message;
        send.disabled = false;
      }
    });
  }
}

// صورة الإيصال بتتصغّر في الجهاز قبل ما تتبعت، عشان تفضل خفيفة.
function shrinkImage(file) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const max = 1000;
      const scale = Math.min(1, max / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * scale);
      c.height = Math.round(img.height * scale);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.72));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('bad image')); };
    img.src = url;
  });
}

function TOAST(msg) {
  const el = document.createElement('div');
  el.className = 'toast';
  el.textContent = msg;
  document.body.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 300); }, 2600);
}

// --------------------------------------------------- استرجاع الباسورد
async function renderForgot() {
  ME = null;
  setNav();
  view.innerHTML = `
    <h1>نسيت الباسورد</h1>
    <p class="muted">اكتب إيميلك، وطلبك هيوصل للإدارة وهي اللي هتبعتلك لينك إعادة تعيين كلمة السر.</p>
    <form class="card" id="forgotForm">
      <label for="email">الإيميل</label>
      <input id="email" type="email" autocomplete="email" required>
      <p class="err" id="err"></p>
      <button class="btn" type="submit">اطلب استرجاع</button>
    </form>
    <p class="small muted"><a href="#/signin">رجوع للدخول</a></p>`;
  view.querySelector('#forgotForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = view.querySelector('#err');
    const btn = view.querySelector('#forgotForm button');
    err.textContent = '';
    btn.disabled = true;
    try {
      await api('reset/start', { method: 'POST', body: { email: view.querySelector('#email').value.trim() } });
      view.innerHTML = `
        <h1>طلبك وصل</h1>
        <div class="card">
          <p>لو الإيميل ده عنده حساب في وِرد، الإدارة هتراجع الطلب وتبعتلك لينك إعادة تعيين كلمة السر على نفس الإيميل.</p>
          <p class="small muted">اللينك صالح لمدة ساعة، وبيشتغل مرة واحدة. لو محتاج تسترجع بسرعة، كلّم الدعم على <a href="mailto:fatmaabdelfatah349@gmail.com">fatmaabdelfatah349@gmail.com</a>.</p>
        </div>
        <p class="small"><a href="#/signin">رجوع للدخول</a></p>`;
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

async function renderReset(token) {
  ME = null;
  setNav();
  if (!token) {
    view.innerHTML = `<h1>لينك غير صحيح</h1><div class="card"><p>اللينك ناقص. اطلب لينك جديد.</p></div>
      <p class="small"><a href="#/forgot">نسيت الباسورد</a></p>`;
    return;
  }
  view.innerHTML = `
    <h1>كلمة سر جديدة</h1>
    <p class="muted">اكتب كلمة السر الجديدة مرتين.</p>
    <form class="card" id="resetForm">
      <label for="pw1">كلمة السر الجديدة</label>
      <input id="pw1" type="password" autocomplete="new-password" required minlength="8">
      <label for="pw2">تاني مرة</label>
      <input id="pw2" type="password" autocomplete="new-password" required minlength="8">
      <p class="err" id="err"></p>
      <button class="btn" type="submit">غيّر كلمة السر</button>
      <p class="small muted">٨ حروف على الأقل.</p>
    </form>`;
  view.querySelector('#resetForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = view.querySelector('#err');
    const btn = view.querySelector('#resetForm button');
    const pw1 = view.querySelector('#pw1').value;
    const pw2 = view.querySelector('#pw2').value;
    err.textContent = '';
    if (pw1.length < 8) { err.textContent = 'كلمة السر لازم ٨ حروف على الأقل.'; return; }
    if (pw1 !== pw2) { err.textContent = 'الكلمتين مش زي بعض.'; return; }
    btn.disabled = true;
    try {
      await api('reset/complete', { method: 'POST', body: { token, password: pw1 } });
      view.innerHTML = `
        <h1>اتغيرت ✓</h1>
        <div class="card"><p>كلمة السر اتغيرت، وكل الأجهزة اللي كانت داخلة اتقفلت. ادخل بكلمة السر الجديدة.</p></div>
        <a class="btn" href="#/signin">ادخل</a>`;
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

// --------------------------------------------------------------- الإعدادات
async function renderSettings() {
  view.innerHTML = `<div class="loading">لحظة…</div>`;
  let st = null;
  try { st = await api(`plus/state?off=${OFF}`); } catch (e) { st = null; }
  const premium = !!(st && st.premium);
  view.innerHTML = `
    <h1>الإعدادات</h1>
    <div class="card">
      <div class="plusRow"><b>الإيميل</b><span>${esc(ME ? ME.email : '')}</span></div>
      <div class="plusRow"><b>الحساب</b><span>${premium ? 'وِرد بلس ✓' : 'مجاني'}</span></div>
      <div class="plusRow"><b>القارئ</b><span>${esc((st && st.reciter) === 'ar.alafasy' ? 'مشاري العفاسي' : 'القارئ اللي اخترته')}</span></div>
      ${premium ? '' : '<a class="btn ghost small" href="#/plus" style="margin-top:10px">افتح وِرد بلس</a>'}
    </div>

    <div class="card">
      <b>امسح حسابي</b>
      <p class="small muted">بيمسح حسابك وكل حاجة فيه نهائيًا: تقدمك في الحفظ، مراجعاتك، اشتراك الإشعارات، وطلب بلس لو موجود. مفيش رجوع بعد كده.</p>
      <label for="delPw">اكتب الباسورد عشان تتأكد</label>
      <input id="delPw" type="password" autocomplete="current-password">
      <p class="err" id="delErr"></p>
      <button class="btn danger" id="delBtn" type="button">امسح حسابي نهائيًا</button>
    </div>

    <p class="small muted"><a href="#/">رجوع للورد</a> · <a href="/privacy">سياسة الخصوصية</a> · <a href="/terms">شروط الاستخدام</a></p>`;

  const btn = view.querySelector('#delBtn');
  btn.addEventListener('click', async () => {
    const err = view.querySelector('#delErr');
    const pw = view.querySelector('#delPw').value;
    err.textContent = '';
    if (!pw) { err.textContent = 'اكتب الباسورد الأول.'; return; }
    if (!confirm('متأكد؟ الحساب والتقدم هيتمسحوا نهائيًا.')) return;
    btn.disabled = true;
    try {
      await api('account/delete', { method: 'POST', body: { password: pw } });
      ME = null;
      try { localStorage.removeItem('wird:me'); } catch (e) {}
      try { const reg = await navigator.serviceWorker?.getRegistration(); } catch (e) {}
      view.innerHTML = `
        <h1>اتمسح</h1>
        <div class="card"><p>حسابك وكل حاجة فيه اتمسحت. لو حبيت ترجع تاني، اعمل حساب جديد في أي وقت.</p></div>
        <a class="btn" href="#/signup">حساب جديد</a>`;
      setNav();
    } catch (ex) {
      err.textContent = ex.message;
      btn.disabled = false;
    }
  });
}

async function renderProgress() {
  view.innerHTML = '<div class="loading">لحظة…</div>';
  let p = null;
  if (online()) {
    try { p = (await api('progress')).progress; } catch { p = localProgress(LOCAL.portion()); }
  } else {
    p = localProgress(LOCAL.portion());
  }
  if (!p) {
    view.innerHTML = `<h1>تقدّمي</h1><p class="muted">لسه مفيش وِرد. <a href="#/setup">اختار سورتك</a>.</p>`;
    return;
  }

  const pips = p.verses.map((v) => {
    const cls = !v.introduced ? '' : v.solid ? 'solid' : v.strength >= 25 ? 'shaky' : 'due';
    return `<span class="pip ${cls}" title="آية ${toAr(v.ayah)}">${toAr(v.ayah)}</span>`;
  }).join('');

  view.innerHTML = `
    ${online() ? '' : offlineNote()}
    <h1>اللي ثابت معاك</h1>
    <div class="card">
      ${p.lines.map((l) => `<div class="line"><span class="dot"></span><span>${esc(l)}</span></div>`).join('')}
    </div>
    <div class="card">
      <div class="between"><b>سورة ${esc(p.plan.surahName)}</b><span class="muted small">${toAr(p.solid)} ثابتة من ${toAr(p.total)}</span></div>
      <div class="strip">${pips}</div>
      <p class="small muted">الأخضر ثابت، والأصفر محتاج تثبيت، واللي عليه إطار مستني مراجعة النهاردة.</p>
    </div>
    <div id="detailZone"></div>
    <a class="btn ghost" href="#/">رجوع</a>`;
  loadProgressDetail();
}

// التحليل المفصّل لبلس: كل آية وحالتها + سجل الالتزام آخر ٣٠ يوم.
async function loadProgressDetail() {
  const zone = view.querySelector('#detailZone');
  if (!zone) return;
  if (!(ME && ME.premium)) {
    zone.innerHTML = `<div class="card">
        <b>تحليل مفصّل في وِرد بلس</b>
        <p class="small muted">كل آية وحالتها وعدد مرات المراجعة، وسجل الالتزام آخر ٣٠ يوم.</p>
        <a class="btn gold" href="#/plus">افتح وِرد بلس</a>
      </div>`;
    return;
  }
  let d;
  try { d = await api('progress/detail'); } catch (ex) {
    zone.innerHTML = `<div class="card small muted">${esc(ex.message)}</div>`;
    return;
  }
  const days = d.days || [];
  const streak = (() => {
    let n = 0;
    const set = new Set(days.filter((x) => x.n > 0).map((x) => x.day));
    const day = new Date();
    for (;;) {
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      if (!set.has(key)) break;
      n += 1;
      day.setDate(day.getDate() - 1);
    }
    return n;
  })();
  zone.innerHTML = `
    <div class="card">
      <div class="between"><b>سجل الالتزام</b><span class="muted small">${toAr(streak)} يوم ورا بعض</span></div>
      <div class="dayStrip">${days.slice(0, 14).reverse().map((x) => `<span class="dayCell ${x.n ? 'on' : ''}" title="${x.day}">${toAr(new Date(x.day).getDate())}</span>`).join('') || '<span class="small muted">لسه مفيش نشاط.</span>'}</div>
      <p class="small muted">آخر ١٤ يوم. المربع الملوّن يعني يوم فيه مراجعة.</p>
    </div>
    <div class="card">
      <b>تحميل السورة أوفلاين</b>
      <p class="small muted">بينزّل تلاوة آيات وِردك على الجهاز، تسمعها من غير نت.</p>
      <button class="btn" id="dlAudio" type="button">حمّل التلاوة (${toAr((d.verses || []).length)} آية)</button>
      <p class="small" id="dlNote"></p>
    </div>
    <div class="card tight">
      <table class="detailTable">
        <thead><tr><th>آية</th><th>القوة</th><th>مراجعات</th><th>تعثّرات</th><th>مستنية</th></tr></thead>
        <tbody>${(d.verses || []).filter((v) => v.introduced).map((v) => `<tr>
            <td>${toAr(v.ayah)}</td>
            <td>${toAr(v.strength)}٪</td>
            <td>${toAr(v.reps)}</td>
            <td>${toAr(v.lapses)}</td>
            <td>${v.dueAt ? new Date(v.dueAt).toLocaleDateString('ar-EG') : '—'}</td>
          </tr>`).join('') || '<tr><td colspan="5" class="muted">لسه مفيش آيات بدأتها.</td></tr>'}</tbody>
      </table>
    </div>`;

  const dl = view.querySelector('#dlAudio');
  if (dl) dl.addEventListener('click', async () => {
    const note = view.querySelector('#dlNote');
    dl.disabled = true;
    try {
      const p = await api('portion');
      const urls = (p.verses || []).map((v) => v.audio).filter(Boolean);
      const cache = await caches.open('wird-media-wird-v2');
      let done = 0;
      let ok = 0;
      for (const u of urls) {
        try {
          const hit = await cache.match(u);
          if (hit) { ok += 1; } else {
            // الـCDN بيرجّع الصوت كـopaque من غير CORS headers، فبنخزنه زي ما السيرفس وركر بيعمل
            const r = await fetch(u, { mode: 'no-cors' });
            if (r && (r.ok || r.type === 'opaque')) { await cache.put(u, r.clone()); ok += 1; }
          }
        } catch (e) { /* آية فشلت مش توقف الباقي */ }
        done += 1;
        if (note) note.textContent = `نزّلت ${toAr(done)} من ${toAr(urls.length)}…`;
      }
      if (note) {
        note.textContent = ok
          ? `خلصت — ${toAr(ok)} آية على الجهاز.`
          : 'مش قادر أنزّل التلاوة دلوقتي. جرّب وانت متصل بالنت.';
      }
    } catch (ex) {
      if (note) note.textContent = ex.message;
    }
    dl.disabled = false;
  });
}

// ------------------------------------------------------------------ boot
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  INSTALL = e;
  setNav();
});
window.addEventListener('appinstalled', () => { INSTALL = null; setNav(); });
window.addEventListener('online', async () => {
  await flushOutbox();
  render();
});

(async () => {
  try {
    const me = await api('me');
    ME = me.user;
    try { localStorage.setItem('wird:me', JSON.stringify(ME)); } catch {}
  } catch {
    ME = null;
    if (!online()) {
      try { ME = JSON.parse(localStorage.getItem('wird:me') || 'null'); } catch { ME = null; }
    }
  }
  if (ME) {
    await flushOutbox();
    refreshPortion();
  }
  setNav();
  render();
})();

window.addEventListener('hashchange', render);
