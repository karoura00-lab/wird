import React, { useState } from 'react';
import { View, Text, Pressable, StyleSheet } from 'react-native';
import { colors } from './theme';
import SessionScreen from './SessionScreen';
import ProgressScreen from './ProgressScreen';
import AccountScreen from './AccountScreen';

export default function Shell({ user, onSignedOut }) {
  const [tab, setTab] = useState('session');
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ flex: 1 }}>
        {tab === 'session' ? <SessionScreen user={user} onSignedOut={onSignedOut} /> : null}
        {tab === 'progress' ? <ProgressScreen onSignedOut={onSignedOut} /> : null}
        {tab === 'account' ? <AccountScreen user={user} onSignedOut={onSignedOut} /> : null}
      </View>
      <View style={s.bar}>
        <Pressable onPress={() => setTab('session')} style={s.tab}>
          <Text style={[s.tabText, tab === 'session' && s.tabOn]}>وردي</Text>
        </Pressable>
        <Pressable onPress={() => setTab('progress')} style={s.tab}>
          <Text style={[s.tabText, tab === 'progress' && s.tabOn]}>تقدّمي</Text>
        </Pressable>
        <Pressable onPress={() => setTab('account')} style={s.tab}>
          <Text style={[s.tabText, tab === 'account' && s.tabOn]}>حسابي</Text>
        </Pressable>
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  bar: { flexDirection: 'row-reverse', borderTopWidth: 1, borderTopColor: colors.greenSoft, backgroundColor: colors.card },
  tab: { flex: 1, alignItems: 'center', paddingVertical: 14 },
  tabText: { color: colors.muted, fontSize: 15 },
  tabOn: { color: colors.text, fontWeight: '600' },
});
