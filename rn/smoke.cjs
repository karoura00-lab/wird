/* Smoke test for the Wird RN screens, run in Node with react-test-renderer.
 * It mocks react-native and react-native-sound, stubs fetch, and renders every
 * screen state. It cannot prove native behaviour (audio, mic, gestures) — only
 * that the JS renders and handles its own data without throwing.
 */
const fs = require('fs');
const path = require('path');
const Module = require('module');
const React = require('react');
const babel = require('@babel/core');

// ---------------------------------------------------------------- transform
const origJs = require.extensions['.js'];
require.extensions['.js'] = function (mod, filename) {
  if (filename.includes('/rnb/src/') && !filename.includes('node_modules')) {
    const code = fs.readFileSync(filename, 'utf8');
    const out = babel.transformSync(code, {
      filename,
      presets: [require.resolve('@react-native/babel-preset')],
      babelrc: false,
      configFile: false,
    });
    return mod._compile(out.code, filename);
  }
  return origJs(mod, filename);
};

// ---------------------------------------------------------------- react-native mock
function comp(name) {
  const C = (props) => {
    let kids = props ? props.children : null;
    if (typeof kids === 'function') kids = kids({ pressed: false });
    return React.createElement(name, props || {}, kids);
  };
  C.displayName = name;
  return C;
}

const listeners = [];
const rn = {
  View: comp('View'),
  Text: comp('Text'),
  TextInput: comp('TextInput'),
  Pressable: comp('Pressable'),
  TouchableOpacity: comp('TouchableOpacity'),
  ScrollView: comp('ScrollView'),
  KeyboardAvoidingView: comp('KeyboardAvoidingView'),
  SafeAreaView: comp('SafeAreaView'),
  ActivityIndicator: comp('ActivityIndicator'),
  RefreshControl: comp('RefreshControl'),
  Image: comp('Image'),
  StatusBar: comp('StatusBar'),
  StyleSheet: { create: (o) => o, flatten: (o) => o, absoluteFill: {} },
  Platform: { OS: 'android', select: (o) => (o.android !== undefined ? o.android : o.default) },
  Linking: { openURL: async () => true, canOpenURL: async () => true },
  PermissionsAndroid: {
    PERMISSIONS: { RECORD_AUDIO: 'android.permission.RECORD_AUDIO' },
    RESULTS: { GRANTED: 'granted', DENIED: 'denied' },
    request: async () => 'granted',
  },
  NativeModules: {
    WirdStore: {
      get: async () => null,
      set: async () => true,
      remove: async () => true,
    },
    WirdSpeech: { isAvailable: async () => true, start: async () => true, stop: () => {}, destroy: () => {} },
    RNSound: {},
  },
  NativeEventEmitter: class {
    constructor() {}
    addListener(name, fn) { listeners.push({ name, fn }); return { remove() {} }; }
  },
};

// ---------------------------------------------------------------- sound mock
class Sound {
  constructor(url, base, cb) { this.url = url; if (cb) setTimeout(() => cb(null), 0); }
  play(cb) { if (cb) this._cb = cb; }
  stop(cb) { if (cb) cb(); }
  release() {}
  static setCategory() {}
}

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'react-native') return rn;
  if (request === 'react-native-sound') return Sound;
  return origLoad.apply(this, arguments);
};

// ---------------------------------------------------------------- fetch stub
let fetchCalls = [];
let routes = {};
const stubFetch = async (url, opts) => {
  fetchCalls.push({ url, opts });
  const key = Object.keys(routes).find((k) => String(url).includes(k));
  if (!key) return { ok: false, status: 500, json: async () => ({ error: 'no stub for ' + url }) };
  const body = typeof routes[key] === 'function' ? routes[key](opts) : routes[key];
  const status = body && body.__status ? body.__status : 200;
  return { ok: status < 400, status, json: async () => body };
};
global.fetch = stubFetch;

// ---------------------------------------------------------------- helpers
const TR = require('react-test-renderer');
const { act } = TR;

function textOf(node) {
  if (node == null || node === false || node === true) return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  if (node.children) return node.children.map(textOf).join(' ');
  if (node.props) return textOf(node.props.children);
  return '';
}

function fullText(tree) {
  return textOf(tree.toJSON());
}

function pressables(inst) {
  return inst.root.findAll((n) => n.props && typeof n.props.onPress === 'function', { deep: true });
}

function pressByLabel(inst, label) {
  const found = pressables(inst).find((n) => textOf(n.props.children).includes(label) || fullTextNode(n).includes(label));
  if (!found) throw new Error('no pressable with label: ' + label);
  return found.props.onPress();
}

function fullTextNode(n) {
  try { return JSON.stringify(n.props.children); } catch (e) { return ''; }
}

async function render(Comp, props) {
  let inst;
  await act(async () => {
    inst = TR.create(React.createElement(Comp, props));
  });
  await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
  return inst;
}

// ---------------------------------------------------------------- fixtures
const verseNew = {
  surah: 112, surahName: 'الإخلاص', ayah: 1, g: 6222,
  text: 'قُلْ هُوَ ٱللَّهُ أَحَدٌ',
  audio: 'https://cdn.islamic.network/quran/audio/128/ar.alafasy/6222.mp3',
};
const stateNew = {
  user: { id: 1, name: 'فاطمة' },
  plan: { id: 1, surah: 112, surahName: 'الإخلاص', from: 1, to: 4, daily: 2, total: 4, introduced: 0 },
  next: { kind: 'new', verseId: 7514, steps: ['listen', 'repeat', 'hidden'], verse: verseNew, previous: null, dueCount: 0, newToday: 0, daily: 2 },
};
const stateReview = {
  ...stateNew,
  next: { kind: 'review', verseId: 7514, steps: ['hidden'], verse: verseNew, dueCount: 2, newToday: 1, daily: 2 },
};
const stateDone = {
  ...stateNew,
  next: { kind: 'done', dueCount: 0, newToday: 2, daily: 2 },
};
const stateSetup = { user: { id: 1, name: 'فاطمة' }, plan: null, next: { kind: 'setup' } };

const results = [];
function check(name, fn) {
  routes = {};
  global.fetch = stubFetch;
  rn.NativeModules.WirdStore.get = async () => null;
  return Promise.resolve()
    .then(fn)
    .then(() => results.push(['PASS', name]))
    .catch((e) => results.push(['FAIL', name, e && e.message]));
}

// ---------------------------------------------------------------- the run
(async () => {
  const Auth = require('./src/AuthScreen').default;
  const Session = require('./src/SessionScreen').default;
  const Progress = require('./src/ProgressScreen').default;
  const Account = require('./src/AccountScreen').default;
  const noop = () => {};

  await check('AuthScreen renders signin', async () => {
    const inst = await render(Auth, { onDone: noop });
    const t = fullText(inst);
    if (!t.includes('وِرد')) throw new Error('missing logo');
    if (!t.includes('نسيت الباسورد؟')) throw new Error('missing forgot link');
  });

  await check('AuthScreen switches to signup', async () => {
    const inst = await render(Auth, { onDone: noop });
    await act(async () => { await pressByLabel(inst, 'اعمل حساب'); });
    const t = fullText(inst);
    if (!t.includes('حساب جديد')) throw new Error('did not switch to signup');
  });

  await check('AuthScreen signs in and calls onDone', async () => {
    routes = { '/api/signin': { token: 'x'.repeat(64), user: { id: 1, name: 'فاطمة', email: 'a@b.c' } } };
    let done = null;
    const inst = await render(Auth, { onDone: (u) => { done = u; } });
    const inputs = inst.root.findAll((n) => n.props && n.type === 'TextInput');
    await act(async () => { inputs[0].props.onChangeText('a@b.c'); });
    await act(async () => { inputs[1].props.onChangeText('secret123'); });
    await act(async () => { await pressByLabel(inst, 'ادخل'); });
    if (!done || done.name !== 'فاطمة') throw new Error('onDone not called with user');
  });

  await check('SessionScreen renders a new verse', async () => {
    routes = { '/api/state': stateNew };
    const inst = await render(Session, { user: { name: 'فاطمة' }, onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('قُلْ هُوَ ٱللَّهُ أَحَدٌ')) throw new Error('verse text missing');
    if (!t.includes('جبتها')) throw new Error('grade buttons missing');
    if (!t.includes('اسمع الآية')) throw new Error('audio button missing');
    if (!t.includes('سمّع')) throw new Error('mic button missing');
  });

  await check('SessionScreen renders a review with the verse hidden', async () => {
    routes = { '/api/state': stateReview };
    const inst = await render(Session, { user: { name: 'فاطمة' }, onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('مراجعة')) throw new Error('review tag missing');
    if (!t.includes('خبّيها وقولها')) throw new Error('hidden state missing');
  });

  await check('SessionScreen grades and advances', async () => {
    routes = { '/api/state': stateNew, '/api/grade': { ok: true, verse: { ayah: 1, strength: 60 }, next: stateDone.next } };
    const inst = await render(Session, { user: { name: 'فاطمة' }, onSignedOut: noop });
    await act(async () => { await pressByLabel(inst, 'جبتها'); });
    const t = fullText(inst);
    if (!t.includes('خلصت ورد النهاردة')) throw new Error('did not advance to done: ' + t.slice(0, 120));
  });

  await check('SessionScreen shows the surah picker when there is no plan', async () => {
    routes = { '/api/state': stateSetup, '/api/surahs': { surahs: [{ n: 1, name: 'الفاتحة', ayahCount: 7 }, { n: 112, name: 'الإخلاص', ayahCount: 4 }], reciters: [] } };
    const inst = await render(Session, { user: { name: 'فاطمة' }, onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('اختار سورة تبدأ بيها')) throw new Error('picker missing');
    if (!t.includes('الإخلاص')) throw new Error('surah list missing');
  });

  await check('SessionScreen signs out on 401', async () => {
    routes = { '/api/state': { __status: 401, error: 'لازم تسجل الدخول الأول' } };
    let out = false;
    await render(Session, { user: { name: 'فاطمة' }, onSignedOut: () => { out = true; } });
    if (!out) throw new Error('onSignedOut not called on 401');
  });

  await check('SessionScreen falls back to the saved state offline', async () => {
    // WirdStore mock returns a cached state; fetch throws like a dead network.
    rn.NativeModules.WirdStore.get = async () => JSON.stringify({ next: stateReview.next, plan: stateReview.plan });
    global.fetch = async () => { throw new TypeError('Network request failed'); };
    const inst = await render(Session, { user: { name: 'فاطمة' }, onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('مش متصل')) throw new Error('offline line missing');
    if (!t.includes('خبّيها وقولها') && !t.includes('قُلْ هُوَ')) throw new Error('cached verse missing');
  });

  await check('ProgressScreen renders the summary and strip', async () => {
    routes = { '/api/progress': { progress: {
      plan: { id: 1, surah: 113, surahName: 'الفلق', from: 1, to: 5, daily: 3 },
      introduced: 2, solid: 0, shaky: 1, dueNow: 0, remaining: 3, total: 5,
      lines: ['معاك آيتين من سورة الفلق، ولسه مفيش آية ثابتة فيهم.', 'آية واحدة محتاجة تثبيت، وهنرجعها.'],
      verses: [{ ayah: 1, introduced: true, solid: false, due: false, strength: 55 }, { ayah: 2, introduced: false, solid: false, due: false, strength: 0 }],
    } } };
    const inst = await render(Progress, { onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('اللي ثابت معاك')) throw new Error('title missing');
    if (!t.includes('الفلق')) throw new Error('surah missing');
    if (!t.includes('آية واحدة محتاجة تثبيت')) throw new Error('lines missing');
  });

  await check('ProgressScreen handles no plan', async () => {
    routes = { '/api/progress': { progress: null, plan: null } };
    const inst = await render(Progress, { onSignedOut: noop });
    if (!fullText(inst).includes('لسه مفيش وِرد')) throw new Error('empty state missing');
  });

  await check('AccountScreen free account', async () => {
    routes = { '/api/plus/state': { premium: false, reciter: 'ar.alafasy', features: [], pending: null } };
    const inst = await render(Account, { user: { name: 'فاطمة', email: 'a@b.c' }, onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('مجاني')) throw new Error('free state missing');
    if (!t.includes('اختيار القارئ في وِرد بلس')) throw new Error('locked reciter missing');
    if (!t.includes('امسح حسابي نهائيًا')) throw new Error('delete button missing');
  });

  await check('AccountScreen premium account lists reciters', async () => {
    routes = {
      '/api/plus/state': { premium: true, reciter: 'ar.husary', features: [], pending: null },
      '/api/surahs': { surahs: [], reciters: [{ id: 'ar.alafasy', name: 'مشاري العفاسي' }, { id: 'ar.husary', name: 'محمود خليل الحصري' }] },
    };
    const inst = await render(Account, { user: { name: 'فاطمة', email: 'a@b.c' }, onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('وِرد بلس ✓')) throw new Error('premium state missing');
    if (!t.includes('محمود خليل الحصري')) throw new Error('reciter list missing');
  });

  await check('AccountScreen shows a pending plus request', async () => {
    routes = { '/api/plus/state': { premium: false, reciter: 'ar.alafasy', features: [], pending: { status: 'pending' } } };
    const inst = await render(Account, { user: { name: 'فاطمة', email: 'a@b.c' }, onSignedOut: noop });
    if (!fullText(inst).includes('مستني مراجعة الدفع')) throw new Error('pending line missing');
  });

  await check('AccountScreen deletes the account after a wrong password error', async () => {
    routes = {
      '/api/plus/state': { premium: false, reciter: 'ar.alafasy', features: [], pending: null },
      '/api/account/delete': { __status: 401, error: 'الباسورد غلط' },
    };
    const inst = await render(Account, { user: { name: 'فاطمة', email: 'a@b.c' }, onSignedOut: noop });
    const input = inst.root.findAll((n) => n.type === 'TextInput')[0];
    await act(async () => { input.props.onChangeText('wrong'); });
    await act(async () => { await pressByLabel(inst, 'امسح حسابي نهائيًا'); });
    if (!fullText(inst).includes('الباسورد غلط')) throw new Error('delete error not shown');
  });


  await check('«سمّع» scores a recitation and saves the estimate', async () => {
    routes = {
      '/api/state': stateNew,
      '/api/grade': { ok: true, verse: { ayah: 1, strength: 60 }, next: stateReview.next },
    };
    const inst = await render(Session, { user: { name: 'فاطمة' }, onSignedOut: noop });
    await act(async () => { await pressByLabel(inst, 'سمّع'); });
    const speech = listeners.filter((l) => l.name === 'wirdSpeech').pop();
    if (!speech) throw new Error('no speech listener registered');
    await act(async () => { speech.fn({ type: 'result', text: 'قل هو الله احد' }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    const t = fullText(inst);
    if (!t.includes('١٠٠')) throw new Error('percent missing: ' + t.slice(0, 160));
    if (!t.includes('ده تقدير')) throw new Error('caveat missing');
    if (!t.includes('اتحفظت')) throw new Error('saved line missing');
    const graded = fetchCalls.filter((c) => String(c.url).includes('/api/grade'));
    if (!graded.length) throw new Error('grade was not posted');
    const body = JSON.parse(graded[0].opts.body);
    if (body.grade !== 'solid') throw new Error('expected solid, got ' + body.grade);
  });

  await check('a manual grade overrides the saved estimate', async () => {
    routes = {
      '/api/state': stateNew,
      '/api/grade': { ok: true, verse: { ayah: 1, strength: 20 }, next: stateDone.next },
    };
    const inst = await render(Session, { user: { name: 'فاطمة' }, onSignedOut: noop });
    await act(async () => { await pressByLabel(inst, 'سمّع'); });
    const speech = listeners.filter((l) => l.name === 'wirdSpeech').pop();
    await act(async () => { speech.fn({ type: 'result', text: 'قل هو الله احد' }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    fetchCalls = [];
    await act(async () => { await pressByLabel(inst, 'نسيتها'); });
    const graded = fetchCalls.filter((c) => String(c.url).includes('/api/grade'));
    if (!graded.length) throw new Error('override was not posted');
    const body = JSON.parse(graded[0].opts.body);
    if (body.grade !== 'forgot') throw new Error('override grade wrong: ' + body.grade);
  });

  await check('junk speech is not graded', async () => {
    routes = { '/api/state': stateNew, '/api/grade': { ok: true, verse: { ayah: 1, strength: 0 }, next: stateDone.next } };
    const inst = await render(Session, { user: { name: 'فاطمة' }, onSignedOut: noop });
    await act(async () => { await pressByLabel(inst, 'سمّع'); });
    const speech = listeners.filter((l) => l.name === 'wirdSpeech').pop();
    fetchCalls = [];
    await act(async () => { speech.fn({ type: 'result', text: 'مرحبا كيف حالك اليوم' }); });
    await act(async () => { await new Promise((r) => setTimeout(r, 10)); });
    const t = fullText(inst);
    if (!t.includes('مسمعتش حاجة واضحة')) throw new Error('junk guard missing');
    if (fetchCalls.filter((c) => String(c.url).includes('/api/grade')).length) throw new Error('junk was graded');
  });


  await check('reminder is offered when there is no browser subscription', async () => {
    routes = {
      '/api/plus/state': { premium: false, reciter: 'ar.alafasy', features: [], pending: null },
      '/api/push/state': { subscribed: false, time: null, devices: 0 },
    };
    const inst = await render(Account, { user: { name: 'فاطمة', email: 'a@b.c' }, onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('تذكير يومي')) throw new Error('reminder card missing');
    if (!t.includes('21:00')) throw new Error('time choices missing');
  });

  await check('reminder is refused when the browser already reminds', async () => {
    routes = {
      '/api/plus/state': { premium: false, reciter: 'ar.alafasy', features: [], pending: null },
      '/api/push/state': { subscribed: true, time: '20:00', devices: 1 },
    };
    const inst = await render(Account, { user: { name: 'فاطمة', email: 'a@b.c' }, onSignedOut: noop });
    const t = fullText(inst);
    if (!t.includes('التذكير شغال من المتصفح')) throw new Error('duplicate guard text missing');
    if (t.includes('21:00')) throw new Error('local time choices should be hidden');
  });

  const fails = results.filter((r) => r[0] === 'FAIL');
  for (const r of results) console.log(r[0], '-', r[1], r[2] ? ':: ' + r[2] : '');
  console.log('\n' + (results.length - fails.length) + '/' + results.length + ' passed');
  process.exit(fails.length ? 1 : 0);
})().catch((e) => { console.error('FATAL', e); process.exit(1); });
