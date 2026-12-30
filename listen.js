// «سمّع» — يسمع التسميع ويقدّر قربه من نص الآية.
// التقدير ده تقريبي، مش حكم على الحفظ: التقييم النهائي بيختاره المستخدم بإيده.

const TASHKEEL = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
const NOT_ARABIC = /[^\u0621-\u064A\s]/g;

export function normArabic(input) {
  return String(input == null ? '' : input)
    .replace(TASHKEEL, '')
    .replace(/[\u0623\u0625\u0622\u0671]/g, '\u0627') // أ إ آ ٱ ← ا
    .replace(/\u0629/g, '\u0647')                     // ة ← ه
    .replace(/\u0649/g, '\u064A')                     // ى ← ي
    .replace(/\u0624/g, '\u0648')                     // ؤ ← و
    .replace(/\u0626/g, '\u064A')                     // ئ ← ي
    .replace(/\u0621/g, '')                           // ء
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

// كلمة قريبة: نفس الحروف تقريبًا (خطأ تحويل صوتي) — نسمح بمسافة واحدة
// أو نسبة تشابه ٧٠٪ على الأقل للكلمات الطويلة.
function near(a, b) {
  if (!a || !b) return false;
  const d = lev(a, b);
  if (d === 0) return true;
  const longest = Math.max(a.length, b.length);
  if (longest <= 3) return d <= 1;
  return d / longest <= 0.3;
}

// محاذاة كلمة بكلمة بين نص الآية واللي سمعه الميكروفون.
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
      const up = score[i - 1][j] + GAP;   // كلمة في الآية ما اتسمعتش
      const left = score[i][j - 1] + GAP; // كلمة زيادة في التسميع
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

const SR = typeof window !== 'undefined'
  ? (window.SpeechRecognition || window.webkitSpeechRecognition)
  : null;
const CAN_RECORD = typeof navigator !== 'undefined'
  && navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function'
  && typeof window !== 'undefined' && typeof window.MediaRecorder === 'function';

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const fmt = (n) => String(n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);

function verdict(percent) {
  if (percent >= 85) return 'قريبة جدًا من النص';
  if (percent >= 50) return 'في حتت محتاجة إعادة';
  return 'لسه محتاجة تسميع تاني';
}

// بيركّب واجهة «سمّع» جوه عنصر موجود، ويرجّع دالة تنضّف أي تسجيل شغال.
export function mountListen({ root, text, onHeard, beforeStart }) {
  if (!root) return () => {};
  let rec = null;
  let stream = null;
  let mediaRec = null;
  let chunks = [];
  let heard = '';
  let running = false;
  let timer = null;
  let stopped = false;

  const supported = !!SR || CAN_RECORD;

  root.innerHTML = `
    <div class="listenCard">
      <button class="btn ghost listenBtn" id="listenStart" ${supported ? '' : 'disabled'}>
        <span class="mic" aria-hidden="true">🎙</span> سمّع
      </button>
      ${supported ? '' : '<p class="listenHint">المتصفح ده مش بيدعم التسجيل. تقدر تقول الآية وتقارنها بنفسك لما تشوفها.</p>'}
      <div class="listenLive" id="listenLive" hidden></div>
      <div class="listenOut" id="listenOut"></div>
    </div>`;

  const btn = root.querySelector('#listenStart');
  const live = root.querySelector('#listenLive');
  const out = root.querySelector('#listenOut');

  const cleanup = () => {
    stopped = true;
    running = false;
    if (timer) { clearInterval(timer); timer = null; }
    try { if (rec) rec.stop(); } catch (e) {}
    try { if (mediaRec && mediaRec.state !== 'inactive') mediaRec.stop(); } catch (e) {}
    try { if (stream) stream.getTracks().forEach((t) => t.stop()); } catch (e) {}
    rec = null; mediaRec = null; stream = null;
  };

  const errorBox = (msg) => {
    live.hidden = true;
    out.innerHTML = `<div class="listenErr">${esc(msg)}</div>
      <button class="btn ghost" id="listenRetry">جرّب تاني</button>`;
    const r = out.querySelector('#listenRetry');
    if (r) r.addEventListener('click', () => start());
    btn.disabled = false;
    btn.innerHTML = '<span class="mic" aria-hidden="true">🎙</span> سمّع';
  };

  const showScore = (heardText) => {
    const r = scoreRecitation(text, heardText);
    // أقل من ٣ كلمات مفهومة: مفيش تسميع يتقيّم، فمفيش تقييم خالص.
    if (r.ok + r.close < 3) {
      live.hidden = true;
      out.innerHTML = `<div class="listenErr">مسمعتش حاجة واضحة، جرّب تاني.</div>
        <button class="btn ghost" id="listenRetry">جرّب تاني</button>`;
      const rt = out.querySelector('#listenRetry');
      if (rt) rt.addEventListener('click', () => start());
      btn.disabled = false;
      btn.innerHTML = '<span class="mic" aria-hidden="true">🎙</span> سمّع';
      return;
    }
    const chips = r.items.map((it) => `<span class="word ${it.state}">${esc(it.text)}</span>`).join(' ');
    out.innerHTML = `
      <div class="listenScore">
        <b>${fmt(r.percent)}٪</b>
        <span>${esc(verdict(r.percent))}</span>
      </div>
      <div class="listenWords" dir="rtl">${chips}</div>
      <div class="listenLegend">
        <span class="lg ok">سمعها صح</span>
        <span class="lg near">شكّ فيها</span>
        <span class="lg miss">فاتت</span>
      </div>
      <p class="listenCaveat">ده تقدير من اللي سمعه الميكروفون. التقييم بيتحفظ تلقائي — ولو مش دقيق، غيّره من الأزرار.</p>
      <details class="listenHeard"><summary>اللي اترصد من كلامك</summary>
        <p dir="rtl">${esc(heardText)}</p></details>
      <button class="btn ghost" id="listenAgain">سمّع تاني</button>`;
    const again = out.querySelector('#listenAgain');
    if (again) again.addEventListener('click', () => start());
    if (typeof onHeard === 'function') onHeard(r);
  };

  async function start() {
    if (!supported) return;
    if (typeof beforeStart === 'function') {
      btn.disabled = true;
      try {
        const gate = await beforeStart();
        if (gate && gate.blocked) {
          btn.disabled = false;
          btn.innerHTML = '<span class="mic" aria-hidden="true">🎙</span> سمّع';
          live.hidden = true;
          out.innerHTML = `<div class="listenLimit">${esc(gate.message)}</div>
            <a class="btn gold" href="#/plus">افتح وِرد بلس</a>`;
          return;
        }
      } catch (e) {
        btn.disabled = false;
        errorBox('مش قادر أتأكد من حسابك دلوقتي. جرّب تاني.');
        return;
      }
    }
    cleanup();
    stopped = false;
    heard = '';
    out.innerHTML = '';
    btn.disabled = true;
    btn.innerHTML = 'بسمعك… <span class="dots">•••</span>';
    live.hidden = false;
    live.innerHTML = '<span class="recDot"></span> بسمعك دلوقتي… قول الآية، ولما تخلص اضغط «وقفت».';

    if (SR) {
      try {
        rec = new SR();
      } catch (e) {
        rec = null;
      }
    }

    if (rec) {
      rec.lang = 'ar-SA';
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      let finalText = '';
      rec.onresult = (ev) => {
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const res = ev.results[i];
          if (res.isFinal) finalText += ' ' + res[0].transcript;
          else interim += ' ' + res[0].transcript;
        }
        heard = (finalText + ' ' + interim).trim();
        live.innerHTML = `<span class="recDot"></span> ${esc(heard || 'بسمعك…')}`;
      };
      rec.onerror = (ev) => {
        const code = ev && ev.error;
        cleanup();
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          errorBox('الميكروفون مرفوض. من إعدادات المتصفح (أو إعدادات الموقع في القفل جنب العنوان) اسمح للميكروفون، وبعدين اضغط «جرّب تاني».');
        } else if (code === 'no-speech') {
          errorBox('مسمعتش صوت. قرّب الموبايل، واتكلم بوضوح.');
        } else if (code === 'network') {
          errorBox('التعرف على الكلام محتاج نت في المتصفح ده. جرّب وانت متصل، أو قول الآية وقارنها بنفسك.');
        } else {
          errorBox('حصلت مشكلة في السماع. جرّب تاني.');
        }
      };
      rec.onend = () => {
        if (stopped) return;
        cleanup();
        live.hidden = true;
        btn.disabled = false;
        btn.innerHTML = '<span class="mic" aria-hidden="true">🎙</span> سمّع';
        showScore(heard);
      };
      try {
        rec.start();
      } catch (e) {
        errorBox('مش قادر أبدأ السماع. جرّب تاني.');
        return;
      }
      running = true;
      timer = setTimeout(() => stop(), 90000);
      btn.disabled = false;
      btn.innerHTML = 'وقفت';
      btn.onclick = () => stop();
      return;
    }

    // fallback: نسجل الصوت ونسمعه للمستخدم يقارن بنفسه
    navigator.mediaDevices.getUserMedia({ audio: true }).then((s) => {
      stream = s;
      chunks = [];
      mediaRec = new MediaRecorder(s);
      mediaRec.ondataavailable = (ev) => { if (ev.data && ev.data.size) chunks.push(ev.data); };
      mediaRec.onstop = () => {
        const blob = new Blob(chunks, { type: chunks[0] ? chunks[0].type : 'audio/webm' });
        const url = URL.createObjectURL(blob);
        cleanup();
        live.hidden = true;
        btn.disabled = false;
        btn.innerHTML = '<span class="mic" aria-hidden="true">🎙</span> سمّع تاني';
        out.innerHTML = `
          <p class="listenCaveat">المتصفح ده مش بيعرف يحوّل الكلام لنص، فمش هقدر أقدّر نسبتك لوحدي. سمع تسجيلك، وبعدين ورّيني الآية وقارن بإيدك.</p>
          <audio controls src="${url}" class="listenAudio"></audio>
          <button class="btn ghost" id="listenReveal">ورّيني الآية أقارن</button>`;
        const rv = out.querySelector('#listenReveal');
        if (rv) rv.addEventListener('click', () => { if (typeof onHeard === 'function') onHeard(null); });
      };
      mediaRec.start();
      running = true;
      btn.disabled = false;
      btn.innerHTML = 'وقفت';
      btn.onclick = () => stop();
      timer = setTimeout(() => stop(), 90000);
    }).catch((err) => {
      cleanup();
      const name = err && err.name;
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        errorBox('الميكروفون مرفوض. من إعدادات المتصفح اسمح للميكروفون للموقع، وبعدين اضغط «جرّب تاني».');
      } else if (name === 'NotFoundError') {
        errorBox('مفيش ميكروفون متاح على الجهاز ده.');
      } else {
        errorBox('مش قادر أوصل للميكروفون. جرّب تاني.');
      }
    });
  }

  function stop() {
    if (!running) return;
    running = false;
    if (timer) { clearInterval(timer); timer = null; }
    btn.disabled = true;
    if (rec) { try { rec.stop(); } catch (e) { cleanup(); } return; }
    if (mediaRec && mediaRec.state !== 'inactive') { try { mediaRec.stop(); } catch (e) { cleanup(); } return; }
    cleanup();
  }

  btn.onclick = () => start();
  return cleanup;
}
