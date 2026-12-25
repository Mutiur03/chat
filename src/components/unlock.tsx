import { useState } from 'react';
import { KeyboardAvoidingView, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/icon';
import { Button, ErrorText, Field, Text } from '@/components/ui';
import { errorText } from '@/lib/backend';
import { confirm } from '@/lib/dialogs';
import { enterCode, startOver } from '@/lib/keys';
import { useMe } from '@/lib/session';
import { wipeAndSignOut } from '@/lib/sign-out';
import { useColors } from '@/lib/theme';

/** Shown after signing in on a device that does not have the account's key yet. */
export function Unlock({ publicKey }: { publicKey: string }) {
  const c = useColors();
  const me = useMe();
  const insets = useSafeAreaInsets();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    if (!enterCode(me, code, publicKey)) setError('That is not the recovery code of this account. Check it and try again.');
  };
  const reset = () =>
    confirm(
      'Start over without the code?',
      'You will not be able to read your earlier messages on any device, and nobody can bring them back. New messages will work. People you chat with will see that your security code changed.',
      'Start over',
      async () => {
        setBusy(true);
        setError(null);
        try {
          await startOver(me);
        } catch (e) {
          setError(errorText(e));
          setBusy(false);
        }
      },
    );

  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: c.bg }}>
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 28, gap: 24, width: '100%', maxWidth: 460, alignSelf: 'center', paddingTop: insets.top + 56, paddingBottom: insets.bottom + 12 }}
      >
        <View style={{ width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: c.card }}>
          <Icon name="lock" size={26} color={c.accent} />
        </View>
        <View style={{ gap: 8 }}>
          <Text accessibilityRole="header" size={36} weight={500} style={{ lineHeight: 42, letterSpacing: -1 }}>Unlock your messages</Text>
          <Text color={c.muted}>Your messages are encrypted, and this device does not have the key yet. Type your recovery code. You find it in Settings on a device where you already use this account.</Text>
        </View>
        <Field label="Recovery code" value={code} onChangeText={setCode} autoCapitalize="characters" autoCorrect={false} autoComplete="off" onSubmitEditing={submit} />
        <ErrorText>{error}</ErrorText>
        <View style={{ flex: 1, justifyContent: 'flex-end', gap: 6 }}>
          <Button title="Unlock" onPress={submit} disabled={!code.trim() || busy} />
          <Button kind="plain" title="I don’t have the code" onPress={reset} busy={busy} />
          <Button kind="plain" title="Sign out" onPress={() => void wipeAndSignOut()} disabled={busy} />
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
