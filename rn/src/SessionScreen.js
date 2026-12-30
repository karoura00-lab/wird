import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, Pressable, StyleSheet, ActivityIndicator, ScrollView, RefreshControl,
  PermissionsAndroid, Platform,
} from 'react-native';
import Sound from 'react-native-sound';
import { colors } from './theme';
import { api, getSurahs, gradeVerse, createPlan, signOut } from './api';
import { scoreRecitation, verdict, toAr } from './recite';
import { storeGet, storeSet, STATE_KEY } from './store';
import { onSpeech, startListening, stopListening, destroyRecognizer, speechAvailable, errorText } from './speech';

const GRADES = [
  { key: 'solid', label: 'جبتها', hint: 'من غير تعثّر' },
  { key: 'shaky', label: 'اتلخبطت شوية', hint: 'وصلتلها بصعوبة' },
  { key: 'forgot', label: 'نسيتها', hint: 'هرجعها بكرة' },
];
const GRADE_LABEL = { solid: 'جبتها', shaky: 'اتلخبطت شوية', forgot: 'نسيتها' };

export default function SessionScreen({ user, onSignedOut }) {
  const [state, setState] = useState(null);
  const [busy, setBusy] = useState(true);
  const [saving, setSaving] = useState(false);
  const [err, setErr] = useState('');
  const [revealed, setRevealed] = useState(true);
  const [lastGrade, setLastGrade] = useState(null);

  // reciter audio
  const [playing, setPlaying] = useState(false);
  const [audioErr, setAudioErr] = useState('');
  const soundRef = React.useRef(null);

  // «سمّع» — the microphone estimate
  const [reciting, setReciting] = useState(false);
  const [heard, setHeard] = useState('');
  const [score, setScore] = useState(null);
  const [reciteErr, setReciteErr] = useState('');
  const [autoSaved, setAutoSaved] = useState(null);
  const [offline, setOffline] = useState(false);

  const verse = state && state.next && state.next.verse ? state.next.verse : null;
  const audioUrl = verse ? verse.audio : null;

  const load = useCallback(async () => {
    setErr('');
    try {
      const out = await api('state?off=-120');
      setState({ next: out.next, plan: out.plan });
      setOffline(false);
      storeSet(STATE_KEY, JSON.stringify({ next: out.next, plan: out.plan }));
      setRevealed(!(out.next && out.next.kind === 'review'));
      setScore(null); setHeard(''); setReciteErr(''); setAutoSaved(null); setLastGrade(null);
    } catch (e) {
      if (e && e.status === 401) return onSignedOut();
      if (!e || !e.status) {
        // Network trouble: show the last saved portion, labelled as such.
        const cached = await storeGet(STATE_KEY);
        if (cached) {
          try {
            const c = JSON.parse(cached);
            setState(c);
            setOffline(true);
            setRevealed(true);
          } catch (err) { setErr('مش متصل، ومفيش ورد محفوظ.'); }
        } else {
          setErr('مش متصل، ومفيش ورد محفوظ.');
        }
      } else {
        setErr(e.message);
      }
    } finally { setBusy(false); }
  }, [onSignedOut]);

  useEffect(() => { load(); }, [load]);

  // ---------------------------------------------------------------- audio
  const stopAudio = useCallback(() => {
    if (soundRef.current) {
      try { soundRef.current.stop(() => {}); soundRef.current.release(); } catch (e) {}
      soundRef.current = null;
    }
    setPlaying(false);
  }, []);

  useEffect(() => () => stopAudio(), [stopAudio]);
  useEffect(() => { stopAudio(); setAudioErr(''); }, [audioUrl, stopAudio]);

  function toggleAudio() {
    if (playing) { stopAudio(); return; }
    if (!audioUrl) return;
    setAudioErr('');
    if (soundRef.current) {
      soundRef.current.play(() => stopAudio());
      setPlaying(true);
      return;
    }
    Sound.setCategory('Playback');
    const snd = new Sound(audioUrl, undefined, (e) => {
      if (e) {
        setAudioErr('الصوت مش راضي يشتغل، جرّب تاني');
        setPlaying(false); soundRef.current = null;
        return;
      }
      soundRef.current = snd;
      setPlaying(true);
      snd.play(() => stopAudio());
    });
  }

  // ---------------------------------------------------------------- «سمّع»
  const handleHeard = useCallback(async (text) => {
    const r = scoreRecitation(verse ? verse.text : '', text);
    // Fewer than three understood words is not a recitation, so no grade at all.
    if (r.ok + r.close < 3) {
      setScore(null);
      setReciteErr('مسمعتش حاجة واضحة، جرّب تاني.');
      return;
    }
    setReciteErr('');
    setScore(r);
    const guess = r.percent >= 85 ? 'solid' : r.percent >= 50 ? 'shaky' : 'forgot';
    const step = state && state.next && state.next.kind === 'new' && state.next.previous ? 'connect' : 'hidden';
    const verseId = state.next.verseId;
    setSaving(true);
    try {
      const out = await gradeVerse(verseId, guess, step);
      setAutoSaved({ verseId, grade: guess, next: out.next, percent: r.percent });
    } catch (e) {
      setReciteErr(`مقدرتش أحفظ التقدير (${e.message}). اختار النتيجة بإيدك.`);
    } finally { setSaving(false); }
  }, [verse, state]);

  // One listener for the life of the screen: partial results must not tear it
  // down mid-recitation, so the handler itself lives in a ref.
  const handlerRef = React.useRef(null);
  handlerRef.current = (ev) => {
    if (!ev) return;
    if (ev.type === 'partial') { setHeard(ev.text || ''); return; }
    if (ev.type === 'result') {
      setReciting(false);
      const text = ev.text || '';
      setHeard(text);
      if (text) handleHeard(text);
      else setReciteErr('مسمعتش حاجة واضحة، جرّب تاني.');
      return;
    }
    if (ev.type === 'error') {
      setReciting(false);
      setReciteErr(errorText(ev.code));
    }
  };

  useEffect(() => {
    const off = onSpeech((ev) => { if (handlerRef.current) handlerRef.current(ev); });
    return () => { off(); stopListening(); destroyRecognizer(); };
  }, []);

  async function startRecite() {
    if (!speechAvailable) {
      setReciteErr('التعرّف على الكلام مش متاح في التطبيق ده.');
      return;
    }
    setReciteErr(''); setScore(null); setHeard(''); setAutoSaved(null);
    try {
      if (Platform.OS === 'android') {
        const ok = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO, {
          title: 'المايك',
          message: 'محتاجين المايك عشان نسمع التسميع ونقدّره.',
          buttonPositive: 'موافق',
          buttonNegative: 'لأ',
        });
        if (ok !== PermissionsAndroid.RESULTS.GRANTED) {
          setReciteErr('المايك مش مسموح. فعّل الصلاحية من إعدادات التطبيق.');
          return;
        }
      }
      stopAudio();
      await startListening('ar-SA');
      setReciting(true);
    } catch (e) {
      setReciting(false);
      setReciteErr('التعرّف على الكلام مش راضي يشتغل على الجهاز ده.');
    }
  }

  function stopRecite() {
    stopListening();
    setReciting(false);
  }

  // ---------------------------------------------------------------- grading
  async function grade(g) {
    if (!state || !state.next || !state.next.verseId) return;
    // The estimate already saved this pick; choosing it again just moves on.
    if (autoSaved && autoSaved.grade === g && autoSaved.next) {
      setState((prev) => ({ ...prev, next: autoSaved.next }));
      setScore(null); setHeard(''); setAutoSaved(null);
      setLastGrade({ grade: g, ayah: verse ? verse.ayah : null });
      setRevealed(false);
      return;
    }
    setSaving(true); setErr('');
    try {
      const step = state.next.kind === 'new' && state.next.previous ? 'connect' : 'hidden';
      const out = await gradeVerse(state.next.verseId, g, step);
      setLastGrade({ grade: g, ayah: out.verse && out.verse.ayah });
      setState((prev) => ({ ...prev, next: out.next }));
      setScore(null); setHeard(''); setAutoSaved(null); setReciteErr('');
      setRevealed(false);
    } catch (e) { setErr(e.message); } finally { setSaving(false); }
  }

  async function pick(surah, ayahCount) {
    setSaving(true); setErr('');
    try {
      await createPlan(surah, 1, Math.min(ayahCount, 20), 5);
      await load();
    } catch (e) { setErr(e.message); } finally { setSaving(false); }
  }

  if (busy) return <View style={s.center}><ActivityIndicator color={colors.gold} /></View>;

  const next = state && state.next;
  const plan = state && state.plan;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={s.wrap}
      refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={colors.text} />}>
      <View style={s.head}>
        <Text style={s.hello}>{user && user.name ? user.name : ''}</Text>
        <Pressable onPress={async () => { await signOut(); onSignedOut(); }}>
          <Text style={s.out}>خروج</Text>
        </Pressable>
      </View>

      {offline ? <Text style={s.offline}>مش متصل — ده آخر ورد محفوظ عندك.</Text> : null}
      {err ? <Text style={s.err}>{err}</Text> : null}
      {plan ? <Text style={s.plan}>سورة {plan.surahName} — {plan.introduced} من {plan.total}</Text> : null}

      {next && next.kind === 'setup' ? <Setup onPick={pick} busy={saving} /> : null}

      {next && (next.kind === 'new' || next.kind === 'review') && verse ? (
        <View>
          <Text style={s.tag}>
            {next.kind === 'review' ? 'مراجعة' : 'آية جديدة'}
            {next.kind === 'new' && next.previous ? ' — وصّلها باللي قبلها' : ''}
          </Text>

          <View style={s.verseCard}>
            {audioUrl ? (
              <Pressable onPress={toggleAudio} style={({ pressed }) => [s.audioBtn, pressed && { opacity: 0.8 }]}>
                <Text style={s.audioText}>{playing ? 'إيقاف' : 'اسمع الآية'}</Text>
              </Pressable>
            ) : null}
            {audioErr ? <Text style={s.audioErr}>{audioErr}</Text> : null}

            {revealed ? (
              <>
                <Text style={s.verse}>{verse.text}</Text>
                <Text style={s.ref}>سورة {verse.surahName} — آية {verse.ayah}</Text>
              </>
            ) : (
              <Pressable onPress={() => setRevealed(true)} style={s.hiddenBox}>
                <Text style={s.hiddenText}>خبّيها وقولها</Text>
                <Text style={s.hiddenHint}>دوس تشوف الآية</Text>
              </Pressable>
            )}
          </View>

          {next.kind === 'new' && next.previous && revealed ? (
            <View style={s.prevCard}>
              <Text style={s.prevLabel}>اللي قبلها</Text>
              <Text style={s.prevText}>{next.previous.text}</Text>
            </View>
          ) : null}

          <View style={s.micRow}>
            <Pressable
              onPress={reciting ? stopRecite : startRecite}
              style={({ pressed }) => [s.micBtn, reciting && s.micBtnOn, pressed && { opacity: 0.85 }]}>
              <Text style={s.micText}>{reciting ? 'وقفت' : '🎙 سمّع'}</Text>
            </Pressable>
          </View>

          {reciting ? (
            <View style={s.liveBox}>
              <Text style={s.liveText}>بسمعك دلوقتي… قول الآية، ولما تخلص اضغط «وقفت».</Text>
              {heard ? <Text style={s.heard}>{heard}</Text> : null}
            </View>
          ) : null}

          {reciteErr ? <Text style={s.reciteErr}>{reciteErr}</Text> : null}

          {score ? (
            <View style={s.scoreCard}>
              <Text style={s.percent}>{toAr(score.percent)}٪</Text>
              <Text style={s.verdict}>{verdict(score.percent)}</Text>
              <View style={s.wordsRow}>
                {score.items.map((it, i) => (
                  <Text key={i} style={[s.word, it.state === 'ok' ? s.wordOk : it.state === 'near' ? s.wordNear : s.wordMiss]}>
                    {it.text}
                  </Text>
                ))}
              </View>
              <View style={s.legend}>
                <Text style={[s.lg, s.wordOk]}>سمعها صح</Text>
                <Text style={[s.lg, s.wordNear]}>شكّ فيها</Text>
                <Text style={[s.lg, s.wordMiss]}>فاتت</Text>
              </View>
              <Text style={s.caveat}>
                ده تقدير من اللي سمعه الميكروفون. التقييم بيتحفظ تلقائي — ولو مش دقيق، غيّره من الأزرار.
              </Text>
              <Pressable onPress={startRecite} style={s.again}><Text style={s.againText}>سمّع تاني</Text></Pressable>
            </View>
          ) : null}

          {autoSaved ? (
            <Text style={s.savedLine}>
              اتحفظت: {GRADE_LABEL[autoSaved.grade]} ({toAr(autoSaved.percent)}٪). لو التقدير مش مظبوط، اختار الصح من تحت.
            </Text>
          ) : null}

          <View style={s.gradeRow}>
            {GRADES.map((g) => (
              <Pressable key={g.key} disabled={saving} onPress={() => grade(g.key)}
                style={({ pressed }) => [s.grade, pressed && { opacity: 0.8 }, saving && { opacity: 0.5 }]}>
                <Text style={s.gradeLabel}>{g.label}</Text>
                <Text style={s.gradeHint}>{g.hint}</Text>
              </Pressable>
            ))}
          </View>

          {lastGrade ? (
            <Text style={s.saved}>
              اتسجلت: {GRADE_LABEL[lastGrade.grade]} — آية {lastGrade.ayah}
            </Text>
          ) : null}
        </View>
      ) : null}

      {next && next.kind === 'done' ? (
        <View style={s.doneCard}>
          <Text style={s.doneTitle}>خلصت ورد النهاردة</Text>
          <Text style={s.doneBody}>
            {next.newToday ? `${next.newToday} آية جديدة` : 'مفيش آيات جديدة النهاردة'}
            {next.dueCount ? `، و${next.dueCount} للمراجعة` : ''}
          </Text>
          <Pressable onPress={load} style={s.reload}><Text style={s.reloadText}>حدّث</Text></Pressable>
        </View>
      ) : null}
    </ScrollView>
  );
}

function Setup({ onPick, busy }) {
  const [surahs, setSurahs] = useState(null);
  useEffect(() => {
    let alive = true;
    getSurahs().then((out) => { if (alive) setSurahs(out.surahs || []); })
      .catch(() => { if (alive) setSurahs([]); });
    return () => { alive = false; };
  }, []);
  if (!surahs) return <ActivityIndicator color={colors.gold} style={{ marginTop: 30 }} />;
  return (
    <View>
      <Text style={s.setupTitle}>اختار سورة تبدأ بيها</Text>
      <Text style={s.setupHint}>٥ آيات في اليوم، وأول ٢٠ آية من السورة</Text>
      {surahs.slice(0, 30).map((s2) => (
        <Pressable key={s2.n} disabled={busy} onPress={() => onPick(s2.n, s2.ayahCount)}
          style={({ pressed }) => [s.surahRow, pressed && { opacity: 0.8 }]}>
          <Text style={s.surahName}>{s2.name}</Text>
          <Text style={s.surahMeta}>{s2.ayahCount} آية</Text>
        </Pressable>
      ))}
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  wrap: { padding: 18, paddingTop: 40, paddingBottom: 28 },
  head: { flexDirection: 'row-reverse', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 },
  hello: { color: colors.text, fontSize: 19, fontWeight: '600' },
  out: { color: colors.muted, fontSize: 14 },
  plan: { color: colors.muted, fontSize: 13, textAlign: 'right', marginBottom: 14 },
  tag: { color: colors.gold, fontSize: 13, textAlign: 'right', marginBottom: 8 },
  verseCard: { backgroundColor: colors.greenSoft, borderRadius: 18, padding: 18, minHeight: 140, justifyContent: 'center' },
  audioBtn: { alignSelf: 'center', backgroundColor: colors.green, borderRadius: 999, paddingHorizontal: 18, paddingVertical: 7, marginBottom: 12 },
  audioText: { color: '#fff', fontSize: 13, fontWeight: '600' },
  audioErr: { color: '#ffd2cc', fontSize: 12, textAlign: 'center', marginBottom: 8 },
  verse: { color: colors.text, fontSize: 24, lineHeight: 44, textAlign: 'center' },
  ref: { color: colors.muted, fontSize: 13, textAlign: 'center', marginTop: 14 },
  hiddenBox: { alignItems: 'center', paddingVertical: 26 },
  hiddenText: { color: colors.text, fontSize: 18, fontWeight: '600' },
  hiddenHint: { color: colors.muted, fontSize: 13, marginTop: 6 },
  prevCard: { backgroundColor: colors.card, borderRadius: 14, padding: 14, marginTop: 10, borderWidth: 1, borderColor: colors.greenSoft },
  prevLabel: { color: colors.muted, fontSize: 12, textAlign: 'right' },
  prevText: { color: colors.text, fontSize: 17, lineHeight: 32, textAlign: 'right', marginTop: 6 },
  micRow: { alignItems: 'center', marginTop: 14 },
  micBtn: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.gold, borderRadius: 999, paddingHorizontal: 22, paddingVertical: 10 },
  micBtnOn: { backgroundColor: colors.danger, borderColor: colors.danger },
  micText: { color: colors.text, fontSize: 15, fontWeight: '600' },
  liveBox: { marginTop: 10, backgroundColor: colors.card, borderRadius: 12, padding: 12 },
  liveText: { color: colors.muted, fontSize: 12, textAlign: 'right' },
  heard: { color: colors.text, fontSize: 14, textAlign: 'right', marginTop: 6 },
  reciteErr: { color: colors.danger, fontSize: 13, textAlign: 'center', marginTop: 10 },
  scoreCard: { marginTop: 12, backgroundColor: colors.card, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: colors.greenSoft },
  percent: { color: colors.gold, fontSize: 26, textAlign: 'center', fontWeight: '700' },
  verdict: { color: colors.text, fontSize: 13, textAlign: 'center', marginTop: 4 },
  wordsRow: { flexDirection: 'row-reverse', flexWrap: 'wrap', justifyContent: 'center', marginTop: 12, gap: 4 },
  word: { fontSize: 17, lineHeight: 30, paddingHorizontal: 4, borderRadius: 6 },
  wordOk: { color: '#7ddba4' },
  wordNear: { color: colors.gold },
  wordMiss: { color: '#e28b80' },
  legend: { flexDirection: 'row-reverse', justifyContent: 'center', gap: 14, marginTop: 10 },
  lg: { fontSize: 11 },
  caveat: { color: colors.muted, fontSize: 11, textAlign: 'center', marginTop: 10, lineHeight: 18 },
  again: { alignSelf: 'center', marginTop: 10, paddingHorizontal: 16, paddingVertical: 6 },
  againText: { color: colors.gold, fontSize: 13 },
  savedLine: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 12, lineHeight: 20 },
  gradeRow: { flexDirection: 'row-reverse', marginTop: 14, gap: 8 },
  grade: { flex: 1, backgroundColor: colors.card, borderRadius: 14, paddingVertical: 12, alignItems: 'center', borderWidth: 1, borderColor: colors.greenSoft },
  gradeLabel: { color: colors.text, fontSize: 14, fontWeight: '600' },
  gradeHint: { color: colors.muted, fontSize: 10, marginTop: 3, textAlign: 'center' },
  saved: { color: colors.muted, fontSize: 12, textAlign: 'center', marginTop: 12 },
  doneCard: { backgroundColor: colors.card, borderRadius: 16, padding: 22, marginTop: 20, alignItems: 'center' },
  doneTitle: { color: colors.text, fontSize: 18, fontWeight: '600' },
  doneBody: { color: colors.muted, fontSize: 14, marginTop: 8, textAlign: 'center' },
  reload: { marginTop: 16, backgroundColor: colors.green, borderRadius: 12, paddingHorizontal: 22, paddingVertical: 10 },
  reloadText: { color: '#fff', fontSize: 15 },
  setupTitle: { color: colors.text, fontSize: 18, textAlign: 'right', fontWeight: '600' },
  setupHint: { color: colors.muted, fontSize: 13, textAlign: 'right', marginTop: 6, marginBottom: 12 },
  surahRow: { flexDirection: 'row-reverse', justifyContent: 'space-between', backgroundColor: colors.card, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, marginBottom: 6 },
  surahName: { color: colors.text, fontSize: 15 },
  surahMeta: { color: colors.muted, fontSize: 12 },
  err: { color: colors.danger, textAlign: 'center', marginVertical: 10 },
  offline: { color: colors.gold, fontSize: 12, textAlign: 'center', marginBottom: 10 },
});
