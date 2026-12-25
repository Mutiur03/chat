import { router } from 'expo-router';
import { useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { Action, Avatar, Button, Card, ErrorText, Field, TabTitle, Text } from '@/components/ui';
import { applyUpdate, checkForUpdate, useAppUpdate, VERSION } from '@/lib/app-update';
import { convex, errorText } from '@/lib/backend';
import { useCalls } from '@/lib/calls-context';
import { confirm, notice } from '@/lib/dialogs';
import { codeSeen } from '@/lib/keys';
import { pickImage, uploadPhoto } from '@/lib/media';
import { unregisterPush } from '@/lib/push';
import { useLive, useReady, useSession } from '@/lib/session';
import { wipeAndSignOut } from '@/lib/sign-out';
import { useColors } from '@/lib/theme';
import { api } from '../../../convex/_generated/api';

const UPDATE = {
  restart: 'Restart to update', available: 'Download new version', downloading: 'Downloading new version…', install: 'Install new version',
};

export default function Settings() {
  const c = useColors();
  const { user } = useSession();
  const ready = useReady();
  const profile = useLive(api.users.me, {});
  const { hangUp, current } = useCalls();
  const update = useAppUpdate();
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState<'name' | 'photo' | 'account' | 'update' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const name = draft ?? profile?.name ?? '';

  async function run(what: NonNullable<typeof busy>, work: () => Promise<void>) {
    setBusy(what);
    setError(null);
    try {
      await work();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(null);
    }
  }
  const leave = async () => {
    hangUp();
    await wipeAndSignOut();
  };
  const askSignOut = () => {
    if (ready && !codeSeen()) {
      notice('Save your recovery code first', 'Without it you cannot read your messages when you sign in again.');
      return router.push('/recovery');
    }
    confirm('Sign out?', 'You need your recovery code to read your messages when you sign in again. Messages that have not been sent yet will be lost.', 'Sign out', () => run('account', async () => {
      await unregisterPush();
      await leave();
    }));
  };

  return (
    <ScrollView
      style={{ backgroundColor: c.bg }}
      contentContainerStyle={{ gap: 14, paddingBottom: 24, width: '100%', maxWidth: 520, alignSelf: 'center' }}
      keyboardShouldPersistTaps="handled"
    >
      <TabTitle>Settings</TabTitle>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Change profile photo"
        disabled={!!busy}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 18, paddingHorizontal: 24, paddingVertical: 12 }}
        onPress={() =>
          run('photo', async () => {
            const image = await pickImage('library', true);
            if (image) await convex.mutation(api.users.update, { avatar_key: await uploadPhoto(image) });
          })
        }
      >
        <Avatar name={profile?.name ?? '?'} image={profile?.avatar_key} size={84} />
        <View style={{ flex: 1 }}>
          <Text numberOfLines={1} size={22} weight={500} style={{ letterSpacing: -0.4 }}>{profile?.name ?? ''}</Text>
          <Text numberOfLines={1} size={15} color={c.muted}>{user?.email}</Text>
          <Text size={15} weight={600} color={c.accent} style={{ paddingTop: 8 }}>{busy === 'photo' ? 'Uploading…' : 'Change photo'}</Text>
        </View>
      </Pressable>
      <Card><Field inCard label="Name" value={name} onChangeText={setDraft} maxLength={60} /></Card>
      {draft !== null && draft.trim() !== profile?.name ? (
        <Button
          style={{ marginHorizontal: 16 }} title="Save name" busy={busy === 'name'} disabled={!draft.trim()}
          onPress={() => run('name', async () => {
            await convex.mutation(api.users.update, { name: draft.trim() });
            setDraft(null);
          })}
        />
      ) : null}
      {error ? <View style={{ paddingHorizontal: 32 }}><ErrorText>{error}</ErrorText></View> : null}
      <Card>
        <Action icon="lock" title="Recovery code" disabled={!ready} onPress={() => router.push('/recovery')} />
        <Action icon="leave" title="Sign out" disabled={!!busy} onPress={askSignOut} />
        <Action
          icon="trash" color={c.danger} title="Delete account" disabled={!!busy || !profile} // opening the profile after a delete would bring it back
          onPress={() => confirm(
            'Delete your account?',
            'Your login, profile and photo are removed for good. Messages you sent stay in other people’s chats, shown as “Deleted account”.',
            'Delete',
            () => run('account', async () => {
              await convex.action(api.users.deleteAccount, {});
              await leave();
            }),
          )}
        />
      </Card>
      {VERSION ? (
        <Card>
          <Action
            icon="retry" disabled={!!busy || !!current || update?.step === 'downloading'} // updating closes the app, and would end a call
            title={busy === 'update' ? 'Checking…' : update ? UPDATE[update.step] : 'Check for updates'}
            onPress={() => run('update', async () => {
              if (update) await applyUpdate();
              else if (!(await checkForUpdate())) notice('No update', 'You have the newest version.');
            })}
          />
        </Card>
      ) : null}
      <Text size={14} color={c.muted} style={{ paddingHorizontal: 32 }}>
        {VERSION ? `Version ${VERSION}\n\n` : ''}Deleting removes your login, profile and photo for good. Messages you sent stay in other people’s chats.
      </Text>
    </ScrollView>
  );
}
