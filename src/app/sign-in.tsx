import { createUserWithEmailAndPassword, sendPasswordResetEmail, signInWithEmailAndPassword, updateProfile } from 'firebase/auth';
import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ring } from '@/components/ticks';
import { Button, ErrorText, Field, Text } from '@/components/ui';
import { auth, errorText } from '@/lib/backend';
import { setSignUpName } from '@/lib/session';
import { call as look, useColors, useWide } from '@/lib/theme';

type Mode = 'in' | 'up' | 'forgot';
const COPY: Record<Mode, { title: string; about: string; action: string }> = {
  in: { title: 'Welcome back', about: 'Sign in to pick up where you left off.', action: 'Sign in' },
  up: { title: 'Create your account', about: 'Your name is what people see.', action: 'Create account' },
  forgot: { title: 'Reset your password', about: 'We will email you a link to set a new one.', action: 'Email me a link' },
};

export default function SignIn() {
  const c = useColors();
  const wide = useWide();
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState<Mode>('in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const go = (next: Mode) => {
    setMode(next);
    setError(null);
    setInfo(null);
    setPassword('');
  };

  async function submit() {
    const address = email.trim();
    if (mode === 'up' && !name.trim()) return setError('Enter your name.');
    if (!address) return setError('Enter your email.');
    if (mode === 'in' && !password) return setError('Enter your password.');
    if (mode === 'up' && password.length < 8) return setError('Use at least 8 characters for the password.');
    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      if (mode === 'in') {
        await signInWithEmailAndPassword(auth, address, password);
      } else if (mode === 'up') {
        setSignUpName(name.trim());
        const { user } = await createUserWithEmailAndPassword(auth, address, password);
        await updateProfile(user, { displayName: name.trim() }).catch(() => {}); // only a spare copy of the name
      } else {
        await sendPasswordResetEmail(auth, address);
        go('in');
        setInfo(`If ${address} has an account, a link to set a new password is on its way. Check spam too.`);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: c.bg }}>
      {wide ? <Welcome /> : null}
      <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            flexGrow: 1, justifyContent: wide ? 'center' : undefined, paddingHorizontal: 28, gap: 24, width: '100%', maxWidth: 460, alignSelf: 'center',
            paddingTop: insets.top + (wide ? 24 : 56), paddingBottom: insets.bottom + (wide ? 24 : 12),
          }}
        >
          {wide ? null : <Ring size={50} count={24} lit={24} length={7} on={c.accent} off={c.accent} />}
          <View style={{ gap: 8, marginBottom: 12 }}>
            <Text accessibilityRole="header" size={36} weight={500} style={{ lineHeight: 42, letterSpacing: -1 }}>{COPY[mode].title}</Text>
            <Text color={c.muted}>{COPY[mode].about}</Text>
          </View>
          {info ? <Text accessibilityLiveRegion="polite" size={15}>{info}</Text> : null}
          {mode === 'up' ? <Field label="Name" value={name} onChangeText={setName} autoComplete="name" maxLength={60} /> : null}
          <Field
            label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoCorrect={false}
            autoComplete="email" keyboardType="email-address"
          />
          {mode !== 'forgot' ? (
            <Field
              label="Password" value={password} onChangeText={setPassword} secureTextEntry
              autoCapitalize="none" autoComplete={mode === 'in' ? 'current-password' : 'new-password'} onSubmitEditing={submit}
            />
          ) : null}
          <ErrorText>{error}</ErrorText>
          {mode === 'in' ? (
            <Pressable accessibilityRole="button" onPress={() => go('forgot')} style={{ alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center', marginTop: -14 }}>
              <Text size={16} weight={600} color={c.accent}>Forgot password?</Text>
            </Pressable>
          ) : null}
          <View style={{ flex: wide ? undefined : 1, justifyContent: 'flex-end', gap: 6 }}>
            <Button title={COPY[mode].action} onPress={submit} busy={busy} />
            <Button kind="plain" title={mode === 'in' ? 'Create an account' : 'Back to sign in'} onPress={() => go(mode === 'in' ? 'up' : 'in')} />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </View>
  );
}

/** The left half on tablets and laptops. The marks count the seconds. */
function Welcome() {
  const [second, setSecond] = useState(() => new Date().getSeconds());
  useEffect(() => {
    const timer = setInterval(() => setSecond(new Date().getSeconds()), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 40, backgroundColor: look.bg }}>
      <Ring size={300} length={14} width={2} lit={second + 1} on={look.tickOn} off={look.tick}>
        <Text size={56} weight={500} color={look.text} style={{ letterSpacing: -2 }}>Chat</Text>
      </Ring>
      <Text size={20} color={look.muted} style={{ textAlign: 'center', maxWidth: 300 }}>Messages, voice and video calls with your people.</Text>
    </View>
  );
}
