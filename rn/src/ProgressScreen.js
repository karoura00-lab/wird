import React, { useEffect, useState, useCallback } from 'react';
import { View, Text, StyleSheet, ActivityIndicator, ScrollView, RefreshControl } from 'react-native';
import { colors } from './theme';
import { api } from './api';

const toAr = (n) => String(n == null ? '' : n).replace(/[0-9]/g, (d) => '٠١٢٣٤٥٦٧٨٩'[d]);

export default function ProgressScreen({ onSignedOut }) {
  const [p, setP] = useState(null);
  const [busy, setBusy] = useState(true);
  const [err, setErr] = useState('');

  const load = useCallback(async () => {
    setErr('');
    try {
      const out = await api('progress?off=-120');
      setP(out.progress || null);
    } catch (e) {
      if (e.status === 401) return onSignedOut();
      setErr(e.message);
    } finally { setBusy(false); }
  }, [onSignedOut]);

  useEffect(() => { load(); }, [load]);

  if (busy) return <View style={s.center}><ActivityIndicator color={colors.gold} /></View>;

  return (
    <ScrollView style={{ flex: 1, backgroundColor: colors.bg }} contentContainerStyle={s.wrap}
      refreshControl={<RefreshControl refreshing={false} onRefresh={load} tintColor={colors.text} />}>
      <Text style={s.title}>اللي ثابت معاك</Text>
      {err ? <Text style={s.err}>{err}</Text> : null}

      {!p ? (
        <Text style={s.empty}>لسه مفيش وِرد. ابدأ من «وردي».</Text>
      ) : (
        <>
          <View style={s.card}>
            {(p.lines || []).map((line, i) => (
              <View key={i} style={s.lineRow}>
                <View style={s.dot} />
                <Text style={s.lineText}>{line}</Text>
              </View>
            ))}
          </View>

          <View style={s.card}>
            <View style={s.between}>
              <Text style={s.surah}>سورة {p.plan.surahName}</Text>
              <Text style={s.meta}>{toAr(p.solid)} ثابتة من {toAr(p.total)}</Text>
            </View>
            <View style={s.strip}>
              {(p.verses || []).map((v) => (
                <View key={v.ayah} style={[s.pip, v.introduced ? (v.solid ? s.pipSolid : (v.strength >= 25 ? s.pipShaky : s.pipDue)) : null]}>
                  <Text style={[s.pipText, v.introduced && { color: '#0f1512' }]}>{toAr(v.ayah)}</Text>
                </View>
              ))}
            </View>
            <Text style={s.legend}>الأخضر ثابت، والأصفر محتاج تثبيت، واللي عليه إطار مستني مراجعة النهاردة.</Text>
          </View>
        </>
      )}
    </ScrollView>
  );
}

const s = StyleSheet.create({
  center: { flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' },
  wrap: { padding: 18, paddingTop: 44 },
  title: { color: colors.text, fontSize: 20, fontWeight: '600', textAlign: 'right', marginBottom: 14 },
  card: { backgroundColor: colors.card, borderRadius: 16, padding: 16, marginBottom: 12, borderWidth: 1, borderColor: colors.greenSoft },
  lineRow: { flexDirection: 'row-reverse', alignItems: 'flex-start', marginBottom: 8 },
  dot: { width: 6, height: 6, borderRadius: 3, backgroundColor: colors.gold, marginLeft: 8, marginTop: 8 },
  lineText: { color: colors.text, fontSize: 14, lineHeight: 24, flex: 1, textAlign: 'right' },
  between: { flexDirection: 'row-reverse', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 },
  surah: { color: colors.text, fontSize: 16, fontWeight: '600' },
  meta: { color: colors.muted, fontSize: 12 },
  strip: { flexDirection: 'row-reverse', flexWrap: 'wrap', gap: 6 },
  pip: { width: 30, height: 30, borderRadius: 8, borderWidth: 1, borderColor: colors.muted, alignItems: 'center', justifyContent: 'center' },
  pipSolid: { backgroundColor: '#3f9d6b', borderColor: '#3f9d6b' },
  pipShaky: { backgroundColor: '#c9a227', borderColor: '#c9a227' },
  pipDue: { backgroundColor: '#8a5a2b', borderColor: '#c08a4a' },
  pipText: { color: colors.muted, fontSize: 12 },
  legend: { color: colors.muted, fontSize: 11, marginTop: 12, textAlign: 'right' },
  empty: { color: colors.muted, fontSize: 14, textAlign: 'right' },
  err: { color: colors.danger, textAlign: 'center', marginBottom: 10 },
});
