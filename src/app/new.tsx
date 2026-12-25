import { router, Stack } from 'expo-router';
import { useState } from 'react';
import { KeyboardAvoidingView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PeoplePicker } from '@/components/people-picker';
import { Button, ErrorText, Field, IconButton, Title } from '@/components/ui';
import { convex, errorText } from '@/lib/backend';
import { expectPeople } from '@/lib/keys';
import { useColors } from '@/lib/theme';
import { api } from '../../convex/_generated/api';

export default function NewChat() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [selected, setSelected] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isGroup = selected.length > 1;

  async function create() {
    setBusy(true);
    setError(null);
    try {
      const id = isGroup
        ? await convex.mutation(api.conversations.createGroup, { title: title.trim(), user_ids: selected })
        : await convex.mutation(api.conversations.createDm, { other: selected[0] });
      expectPeople(id, selected, !isGroup);
      router.dismissTo('/');
      router.push(`/chat/${id}`);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  }

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={insets.top + 56} style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen options={{ headerLeft: () => null, headerBackVisible: false, headerRight: () => <IconButton icon="close" label="Close" onPress={() => router.back()} /> }} />
      <PeoplePicker
        header={<Title>New chat</Title>}
        selected={selected}
        onToggle={(id) => setSelected((all) => (all.includes(id) ? all.filter((x) => x !== id) : [...all, id]))}
      />
      {selected.length ? (
        <View style={{ paddingHorizontal: 24, paddingTop: 16, paddingBottom: insets.bottom + 16, gap: 16, borderTopWidth: 1, borderColor: c.line, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
          {isGroup ? <Field label="Group name" value={title} onChangeText={setTitle} maxLength={80} /> : null}
          <ErrorText>{error}</ErrorText>
          <Button title={isGroup ? `Create group with ${selected.length} people` : 'Start chat'} busy={busy} disabled={isGroup && !title.trim()} onPress={create} />
        </View>
      ) : null}
    </KeyboardAvoidingView>
  );
}
