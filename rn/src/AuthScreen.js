import React, { useState } from 'react';
import { View, Text, TextInput, Pressable, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform, ScrollView, Linking } from 'react-native';
import { colors } from './theme';
import { signIn, signUp } from './api';

export default function AuthScreen({ onDone }) {
  const [mode, setMode] = useState('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const isSignup = mode === 'signup';

  async function submit() {
    if (busy) return;
    setErr('');
    if (!email.trim() || !password) { setErr('اكتب الإيميل والباسورد'); return; }
    if (isSignup && !name.trim()) { setErr('اكتب اسمك'); return; }
    setBusy(true);
    try {
      const out = isSignup
        ? await signUp(name.trim(), email.trim(), password)
        : await signIn(email.trim(), password);
      onDone(out.user);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={s.wrap} keyboardShouldPersistTaps="handled">
        <Text style={s.logo}>وِرد</Text>
        <Text style={s.sub}>{isSignup ? 'حساب جديد' : 'دخول'}</Text>
        <Text style={s.hint}>{isSignup ? 'ابدأ وردك اليومي من القرآن' : 'كمّل من حيث وقفت'}</Text>

        {isSignup ? (
          <>
            <Text style={s.label}>اسمك</Text>
            <TextInput style={s.input} value={name} onChangeText={setName} autoComplete="name" textAlign="right" placeholderTextColor={colors.muted} />
          </>
        ) : null}

        <Text style={s.label}>الإيميل</Text>
        <TextInput style={s.input} value={email} onChangeText={setEmail} keyboardType="email-address"
          autoCapitalize="none" autoCorrect={false} autoComplete="email" textAlign="right" placeholderTextColor={colors.muted} />

        <Text style={s.label}>الباسورد</Text>
        <TextInput style={s.input} value={password} onChangeText={setPassword} secureTextEntry
          autoCapitalize="none" textAlign="right" placeholderTextColor={colors.muted} />

        {err ? <Text style={s.err}>{err}</Text> : null}

        <Pressable style={({ pressed }) => [s.btn, pressed && { opacity: 0.85 }, busy && { opacity: 0.6 }]} onPress={submit} disabled={busy}>
          {busy ? <ActivityIndicator color="#fff" /> : <Text style={s.btnText}>{isSignup ? 'اعمل الحساب' : 'ادخل'}</Text>}
        </Pressable>

        <Pressable onPress={() => { setErr(''); setMode(isSignup ? 'signin' : 'signup'); }}>
          <Text style={s.switch}>{isSignup ? 'عندك حساب؟ ادخل' : 'ما عندكش حساب؟ اعمل حساب'}</Text>
        </Pressable>

        {!isSignup ? (
          <Pressable onPress={() => Linking.openURL('https://wird-iota-ten.vercel.app/#/forgot').catch(() => setErr('مش قادر أفتح المتصفح'))}>
            <Text style={s.forgot}>نسيت الباسورد؟</Text>
          </Pressable>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  wrap: { flexGrow: 1, backgroundColor: colors.bg, padding: 24, justifyContent: 'center' },
  logo: { color: colors.text, fontSize: 40, textAlign: 'center', fontWeight: '700' },
  sub: { color: colors.text, fontSize: 20, textAlign: 'center', marginTop: 12 },
  hint: { color: colors.muted, fontSize: 14, textAlign: 'center', marginTop: 6, marginBottom: 20 },
  label: { color: colors.muted, fontSize: 13, marginTop: 12, marginBottom: 6, textAlign: 'right' },
  input: { backgroundColor: colors.card, color: colors.text, borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, fontSize: 16, borderWidth: 1, borderColor: colors.greenSoft },
  btn: { backgroundColor: colors.green, borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 20 },
  btnText: { color: '#fff', fontSize: 17, fontWeight: '600' },
  err: { color: colors.danger, textAlign: 'center', marginTop: 12 },
  switch: { color: colors.gold, textAlign: 'center', marginTop: 18, fontSize: 15 },
  forgot: { color: colors.muted, textAlign: 'center', marginTop: 14, fontSize: 13 },
});
