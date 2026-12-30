import React, { useEffect, useState } from 'react';
import { SafeAreaView, StatusBar, StyleSheet, View, ActivityIndicator } from 'react-native';
import AuthScreen from './src/AuthScreen';
import Shell from './src/Shell';
import { colors } from './src/theme';
import { setToken, api, loadSavedToken } from './src/api';
import { storeGet, storeSet, storeRemove, USER_KEY } from './src/store';

export default function App() {
  const [user, setUser] = useState<any>(null);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    (async () => {
      const t = await loadSavedToken();
      if (!t) { setChecking(false); return; }
      try {
        const me = await api('me');
        setUser(me.user);
        storeSet(USER_KEY, JSON.stringify(me.user));
      } catch (e: any) {
        if (e && e.status === 401) {
          setToken(null);
          storeRemove(USER_KEY);
        } else {
          // Offline at start: keep the saved session and let the session screen
          // show the last saved state with a clear "not connected" line.
          const saved = await storeGet(USER_KEY);
          if (saved) { try { setUser(JSON.parse(saved)); } catch (err) {} }
        }
      } finally { setChecking(false); }
    })();
  }, []);

  function onDone(u: any) {
    setUser(u);
    storeSet(USER_KEY, JSON.stringify(u));
  }

  function onSignedOut() {
    setToken(null);
    storeRemove(USER_KEY);
    setUser(null);
  }

  return (
    <SafeAreaView style={s.root}>
      <StatusBar barStyle="light-content" backgroundColor={colors.bg} />
      {checking ? (
        <View style={s.center}><ActivityIndicator color={colors.gold} /></View>
      ) : user ? (
        <Shell user={user} onSignedOut={onSignedOut} />
      ) : (
        <AuthScreen onDone={onDone} />
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  root: { flex: 1, backgroundColor: colors.bg },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
});
