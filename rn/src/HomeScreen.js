import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, Pressable, StyleSheet, ActivityIndicator, ScrollView, RefreshControl } from 'react-native';
import { colors } from './theme';
import { getState, signOut } from './api';

export default function HomeScreen({ user, onSignedOut }) {
  const [state, setState] = useState(null);
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(true);

  const load = useCallback(async () => {
    setErr('');
    try {
      const out = await getState();
      setState(out);
    } catch (e) {
      if (e.status === 401) return onSignedOut();
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }, [onSignedOut]);

  useEffect(() => { load(); }, [load]);

  const today = state && state.today ? state.today : null;
  const plan = state && state.plan ? state.plan : null;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }}
      contentContainerStyle={s.wrap}
      refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={colors.text} />}>
      <View style={s.head}>
        <Text style={s.hello}>أهلاً {user && user.name ? user.name : ''}</Text>
        <Pressable onPress={async () => { await signOut(); onSignedOut(); }}>
          <Text style={s.out}>خروج</Text>
        </Pressable>
      </View>

      {busy ? <ActivityIndicator color={colors.gold} style={{ marginTop: 40 }} /> : null}
      {err ? <Text style={s.err}>{err}</Text> : null}

      {plan ? (
        <View style={s.card}>
          <Text style={s.cardTitle}>سورة {plan.surahName || ''}</Text>
          <Text style={s.cardBody}>
            {plan.daily ? `ورد النهاردة ${plan.daily} آيات` : 'وردك اليومي'}
            {typeof plan.introduced === 'number' ? `، خلّصت ${plan.introduced}` : ''}
          </Text>
        </View>
      ) : null}

      {today ? (
        <View style={[s.card, s.verseCard]}>
          <Text style={s.verse}>{today.text || ''}</Text>
          <Text style={s.ref}>{today.surahName ? `سورة ${today.surahName} — آية ${today.ayah}` : ''}</Text>
        </View>
      ) : (!busy && !err ? <Text style={s.empty}>مفيش آية مفتوحة دلوقتي. اسحب لتحت للتحديث.</Text> : null)}

      {state && state.user && state.user.premium ? (
        <Text style={s.premium}>وِرد بلس ✓</Text>
      ) : null}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  wrap: { padding: 20, paddingTop: 48 },
  head: { flexDirection: 'row-reverse', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 },
  hello: { color: colors.text, fontSize: 20, fontWeight: '600' },
  out: { color: colors.muted, fontSize: 14 },
  card: { backgroundColor: colors.card, borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: colors.greenSoft },
  cardTitle: { color: colors.text, fontSize: 17, textAlign: 'right', fontWeight: '600' },
  cardBody: { color: colors.muted, fontSize: 14, textAlign: 'right', marginTop: 6 },
  verseCard: { backgroundColor: colors.greenSoft, paddingVertical: 22 },
  verse: { color: colors.text, fontSize: 22, lineHeight: 40, textAlign: 'center' },
  ref: { color: colors.muted, fontSize: 13, textAlign: 'center', marginTop: 12 },
  empty: { color: colors.muted, textAlign: 'center', marginTop: 30 },
  err: { color: colors.danger, textAlign: 'center', marginTop: 16 },
  premium: { color: colors.gold, textAlign: 'center', marginTop: 18, fontSize: 14 },
});
