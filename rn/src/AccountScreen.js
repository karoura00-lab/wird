import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, ScrollView, RefreshControl, Linking, TextInput, Platform, PermissionsAndroid } from 'react-native';
import { colors } from './theme';
import { api, setReciter, getSurahs, signOut, deleteAccount } from './api';
import { storeRemove, STATE_KEY } from './store';
import { getReminderState, setDailyReminder, cancelDailyReminder, toArTime } from './reminder';

const WEB = 'https://wird-iota-ten.vercel.app';

export default function AccountScreen({ user, onSignedOut }) {
  const [st, setSt] = useState(null);
  const [reciters, setReciters] = useState([]);
  const [busy, setBusy] = useState(true);
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [push, setPush] = useState(null);
  const [rem, setRem] = useState(null);
  const [remNote, setRemNote] = useState('');
  const [pw, setPw] = useState('');
  const [delErr, setDelErr] = useState('');
  const [deleting, setDeleting] = useState(false);

  const load = useCallback(async () => {
    setErr('');
    try {
      const out = await api('plus/state?off=-120');
      setSt(out);
      let ps = null;
      try { ps = await api('push/state'); } catch (e) { ps = null; }
      setPush(ps);
      const r = await getReminderState();
      setRem(r);
      // Duplicate guard: if the account already gets reminders from the browser,
      // a local alarm would remind twice. Drop any local one we set earlier.
      if (ps && ps.subscribed && r && r.enabled) {
        await cancelDailyReminder();
        setRem({ ...r, enabled: false });
      }
      if (out.premium) {
        try {
          const s2 = await getSurahs();
          setReciters(s2.reciters || []);
        } catch (e) { setReciters([]); }
      }
    } catch (e) {
      if (e.status === 401) return onSignedOut();
      setErr(e.message);
    } finally { setBusy(false); }
  }, [onSignedOut]);

  useEffect(() => { load(); }, [load]);

  async function pickReciter(id) {
    setNote('');
    try {
      await setReciter(id);
      setSt((prev) => ({ ...prev, reciter: id }));
      setNote('اتحفظ.');
    } catch (e) {
      if (e.status === 402) setNote(e.message);
      else setNote(e.message);
    }
  }

  const open = (url) => Linking.openURL(url).catch(() => setNote('مش قادر أفتح المتصفح'));

  async function turnOnReminder(hour, minute) {
    setRemNote('');
    try {
      if (Platform.OS === 'android' && Platform.Version >= 33) {
        const ok = await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.POST_NOTIFICATIONS);
        if (ok !== PermissionsAndroid.RESULTS.GRANTED) {
          setRemNote('الإشعارات مش مسموحة. فعّلها من إعدادات التطبيق الأول.');
          return;
        }
      }
      await setDailyReminder(hour, minute);
      setRem({ enabled: true, hour, minute });
      setRemNote('التذكير اتظبط.');
    } catch (e) {
      setRemNote(e.message || 'مقدرتش أظبط التذكير');
    }
  }

  async function turnOffReminder() {
    setRemNote('');
    try {
      await cancelDailyReminder();
      setRem({ enabled: false, hour: 20, minute: 0 });
      setRemNote('التذكير اتوقف.');
    } catch (e) {
      setRemNote(e.message || 'مقدرتش أوقف التذكير');
    }
  }

  async function removeAccount() {
    setDelErr('');
    if (!pw) { setDelErr('اكتب الباسورد الأول'); return; }
    setDeleting(true);
    try {
      await deleteAccount(pw);
      await storeRemove(STATE_KEY);
      onSignedOut();
    } catch (e) {
      setDelErr(e.message);
    } finally { setDeleting(false); }
  }

  if (busy) return <View style={s.center}><ActivityIndicator color={colors.gold} /></View>;

  const premium = !!(st && st.premium);
  const pending = st && st.pending && st.pending.status === 'pending' ? st.pending : null;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={s.wrap}
      refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={colors.text} />}>
      <Text style={s.title}>حسابي</Text>
      {err ? <Text style={s.err}>{err}</Text> : null}

      <View style={s.card}>
        <Row label="الإيميل" value={user && user.email ? user.email : ''} />
        <Row label="الحساب" value={premium ? 'وِرد بلس ✓' : 'مجاني'} />
        <Row label="القارئ" value={premium ? reciterName(reciters, st.reciter) : 'مشاري العفاسي'} />
        {!premium ? (
          <Pressable onPress={() => open(`${WEB}/#/plus`)} style={s.plusBtn}>
            <Text style={s.plusText}>افتح وِرد بلس</Text>
          </Pressable>
        ) : null}
        {pending ? (
          <Text style={s.pending}>طلب بلس وصل، ومستني مراجعة الدفع.</Text>
        ) : null}
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>القارئ</Text>
        {premium ? (
          <>
            <Text style={s.cardHint}>بيتغير في كل التلاوات اللي بعد كده.</Text>
            {reciters.map((r) => (
              <Pressable key={r.id} onPress={() => pickReciter(r.id)} style={[s.reciterRow, st.reciter === r.id && s.reciterOn]}>
                <Text style={[s.reciterName, st.reciter === r.id && s.reciterNameOn]}>{r.name}</Text>
                {st.reciter === r.id ? <Text style={s.tick}>✓</Text> : null}
              </Pressable>
            ))}
          </>
        ) : (
          <>
            <Text style={s.locked}>اختيار القارئ في وِرد بلس</Text>
            <Pressable onPress={() => open(`${WEB}/#/plus`)} style={s.plusBtn}>
              <Text style={s.plusText}>افتح وِرد بلس</Text>
            </Pressable>
          </>
        )}
        {note ? <Text style={s.note}>{note}</Text> : null}
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>تذكير يومي</Text>
        {push && push.subscribed ? (
          <Text style={s.cardHint}>التذكير شغال من المتصفح، والتطبيق مش هيضيف تذكير تاني عشان ميتكررش.</Text>
        ) : rem && rem.enabled ? (
          <>
            <Text style={s.cardHint}>التذكير مظبوط على {toArTime(rem.hour, rem.minute)} كل يوم.</Text>
            <Pressable onPress={turnOffReminder} style={s.plusBtn}><Text style={s.plusText}>وقّف التذكير</Text></Pressable>
          </>
        ) : (
          <>
            <Text style={s.cardHint}>اختار وقت يفتكرك فيه وِرد.</Text>
            <View style={s.timeRow}>
              {[[6, 0], [12, 0], [18, 0], [21, 0]].map(([h, m]) => (
                <Pressable key={`${h}:${m}`} onPress={() => turnOnReminder(h, m)} style={s.timeBtn}>
                  <Text style={s.timeText}>{toArTime(h, m)}</Text>
                </Pressable>
              ))}
            </View>
          </>
        )}
        {remNote ? <Text style={s.note}>{remNote}</Text> : null}
      </View>

      <View style={s.card}>
        <Pressable onPress={() => open(`${WEB}/privacy`)} style={s.linkRow}><Text style={s.link}>سياسة الخصوصية</Text></Pressable>
        <Pressable onPress={() => open(`${WEB}/terms`)} style={s.linkRow}><Text style={s.link}>شروط الاستخدام</Text></Pressable>
      </View>

      <View style={s.card}>
        <Text style={s.cardTitle}>امسح حسابي</Text>
        <Text style={s.dangerText}>
          بيمسح حسابك وكل حاجة فيه نهائيًا: تقدمك في الحفظ، مراجعاتك، اشتراك الإشعارات، وطلب بلس لو موجود. مفيش رجوع بعد كده.
        </Text>
        <Text style={s.label}>اكتب الباسورد عشان تتأكد</Text>
        <TextInput
          style={s.input}
          value={pw}
          onChangeText={setPw}
          secureTextEntry
          autoCapitalize="none"
          textAlign="right"
          placeholderTextColor={colors.muted}
        />
        {delErr ? <Text style={s.delErr}>{delErr}</Text> : null}
        <Pressable onPress={removeAccount} disabled={deleting}
          style={({ pressed }) => [s.delBtn, pressed && { opacity: 0.85 }, deleting && { opacity: 0.6 }]}>
          {deleting ? <ActivityIndicator color="#fff" /> : <Text style={s.delText}>امسح حسابي نهائيًا</Text>}
        </Pressable>
      </View>

      <Pressable onPress={async () => { await signOut(); onSignedOut(); }} style={s.outBtn}>
        <Text style={s.outText}>خروج</Text>
      </Pressable>
    </ScrollView>
  );
}

function reciterName(list, id) {
  const r = (list || []).find((x) => x.id === id);
  return r ? r.name : 'مشاري العفاسي';
}

function Row({ label, value }) {
  return (
    <View style={s.row}>
      <Text style={s.rowLabel}>{label}</Text>
      <Text style={s.rowValue}>{value}</Text>
    </View>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  wrap: { padding: 18, paddingTop: 44, paddingBottom: 24 },
  title: { color: colors.text, fontSize: 20, fontWeight: '600', textAlign: 'right', marginBottom: 14 },
  card: { backgroundColor: colors.card, borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: colors.greenSoft },
  row: { flexDirection: 'row-reverse', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 6 },
  rowLabel: { color: colors.muted, fontSize: 13 },
  rowValue: { color: colors.text, fontSize: 14, flexShrink: 1, textAlign: 'left', marginRight: 12 },
  plusBtn: { marginTop: 12, backgroundColor: colors.green, borderRadius: 12, paddingVertical: 11, alignItems: 'center' },
  plusText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  pending: { color: colors.gold, fontSize: 12, marginTop: 10, textAlign: 'right' },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '600', textAlign: 'right' },
  cardHint: { color: colors.muted, fontSize: 12, textAlign: 'right', marginTop: 4, marginBottom: 8 },
  reciterRow: { flexDirection: 'row-reverse', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 10, borderRadius: 10, marginTop: 6, borderWidth: 1, borderColor: 'transparent' },
  reciterOn: { backgroundColor: colors.greenSoft, borderColor: colors.gold },
  reciterName: { color: colors.text, fontSize: 14 },
  reciterNameOn: { fontWeight: '600' },
  tick: { color: colors.gold, fontSize: 14 },
  locked: { color: colors.muted, fontSize: 13, textAlign: 'right', marginTop: 4 },
  note: { color: colors.muted, fontSize: 12, textAlign: 'right', marginTop: 8 },
  linkRow: { paddingVertical: 10 },
  timeRow: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  timeBtn: { backgroundColor: colors.greenSoft, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  timeText: { color: colors.text, fontSize: 14 },
  link: { color: colors.gold, fontSize: 14, textAlign: 'right' },
  outBtn: { alignItems: 'center', paddingVertical: 14 },
  outText: { color: colors.muted, fontSize: 14 },
  dangerText: { color: colors.muted, fontSize: 12, lineHeight: 20, textAlign: 'right', marginTop: 6 },
  label: { color: colors.muted, fontSize: 12, textAlign: 'right', marginTop: 12, marginBottom: 6 },
  input: { backgroundColor: colors.bg, color: colors.text, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 15, borderWidth: 1, borderColor: colors.greenSoft },
  delErr: { color: colors.danger, fontSize: 12, textAlign: 'right', marginTop: 8 },
  delBtn: { marginTop: 12, backgroundColor: colors.danger, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  delText: { color: '#fff', fontSize: 14, fontWeight: '600' },
  err: { color: colors.danger, textAlign: 'center', marginBottom: 10 },
});
