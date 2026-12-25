import { router, usePathname } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, Platform, Pressable, View } from 'react-native';
import { StatusTicks } from '@/components/message-bubble';
import { Icon } from '@/components/icon';
import { Avatar, Button, Empty, IconButton, Row, SearchField, TabTitle, Text, type IconName } from '@/components/ui';
import { applyUpdate, useAppUpdate, useUpdateChecks } from '@/lib/app-update';
import { errorText } from '@/lib/backend';
import { callTitle, useCalls } from '@/lib/calls-context';
import { useChats, type Conversation } from '@/lib/chat';
import { notice } from '@/lib/dialogs';
import { shortWhen } from '@/lib/format';
import { codeSeen, readMessage, useKeys } from '@/lib/keys';
import { useMe, useReady } from '@/lib/session';
import { goTo } from '@/lib/nav';
import { useColors, useWide } from '@/lib/theme';

const LABELS: Record<string, string> = { image: 'Photo', voice: 'Voice message', file: 'File' };
function preview(x: Conversation, me: string) {
  if (x.last_call) return callTitle(x.last_call, x.last_call.caller_id === me);
  const m = x.last_message;
  if (!m) return 'No messages yet';
  const read = readMessage(x.id, m);
  const text = m.deleted_at ? 'Message deleted' : read.state !== 'ok' ? 'Encrypted message' : (LABELS[read.kind!] ?? read.body?.slice(0, 200) ?? '');
  const line = read.warning ? `${read.warning}: ${text}` : text;
  return m.sender_id === me && !x.last_status ? `You: ${line}` : line;
}

export function ChatList() {
  const c = useColors();
  const wide = useWide();
  const path = usePathname();
  const me = useMe();
  const ready = useReady();
  useKeys();
  const { conversations, online } = useChats();
  const [search, setSearch] = useState('');
  const query = search.trim().toLowerCase();
  const shown = conversations?.filter((x) => x.title.toLowerCase().includes(query));

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <TabTitle right={<IconButton icon="add" label="New chat" size={26} onPress={() => router.push('/new')} />}>Chats</TabTitle>
      {conversations === null ? (
        <ActivityIndicator style={{ flex: 1 }} color={c.accent} />
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(x) => x.id}
          contentContainerStyle={{ flexGrow: 1 }}
          keyboardShouldPersistTaps="handled"
          ListHeaderComponent={
            <>
              {conversations.length ? <SearchField label="Search chats" value={search} onChangeText={setSearch} /> : null}
              <NewVersion />
              {ready && !codeSeen() ? <SaveCode /> : null}
              {Platform.OS === 'web' ? <AllowPopups /> : null}
            </>
          }
          ListEmptyComponent={
            query ? (
              <Empty title="No matches" message={`No chat is called “${search.trim()}”.`} />
            ) : wide ? (
              <Text size={15} color={c.muted} style={{ paddingHorizontal: 24, paddingVertical: 12 }}>No chats yet</Text>
            ) : (
              <Empty title="No chats yet" message="Pick someone to send your first message.">
                <Button title="Start a chat" onPress={() => router.push('/new')} />
              </Empty>
            )
          }
          renderItem={({ item }) => (
            <Row
              left={<Avatar name={item.title} image={item.avatar_key} group={item.kind === 'group'} online={!!item.other_id && online.has(item.other_id)} />}
              title={item.title}
              bold={item.unread > 0}
              subtitleLeft={item.last_status && !item.last_call ? <StatusTicks status={item.last_status} /> : null}
              subtitle={preview(item, me)}
              selected={wide ? path.endsWith(`/${item.id}`) : undefined}
              onPress={() => goTo(`/chat/${item.id}`)}
              right={
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <Text size={13} color={item.unread ? c.accent : c.muted}>{shortWhen(item.last_message_at)}</Text>
                  {item.unread ? (
                    <View style={{ minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: c.accent, alignItems: 'center', justifyContent: 'center' }}>
                      <Text accessibilityLabel={`${item.unread} unread`} size={13} weight={600} color={c.onAccent}>{item.unread > 99 ? '99+' : item.unread}</Text>
                    </View>
                  ) : null}
                </View>
              }
            />
          )}
        />
      )}
    </View>
  );
}

function NewVersion() {
  useUpdateChecks();
  const update = useAppUpdate();
  const { current } = useCalls();
  if (!update || current) return null; // both kinds close the app, which would end the call
  const [title, text] =
    update.step === 'restart' ? ['Update ready', 'Tap to restart Chat. It takes a moment.']
    : update.step === 'downloading' ? ['Downloading the new version', `${Math.floor(update.progress * 100)}% of ${megabytes(update.size)}`]
    : update.step === 'install' ? ['New version downloaded', 'Tap to install it. Your chats stay.']
    : ['New version of Chat', `Tap to download, ${megabytes(update.size)}.`];
  return (
    <Tip
      icon="down" title={title} text={text}
      onPress={() => applyUpdate().catch((e) => notice('Could not update', errorText(e)))}
    />
  );
}
const megabytes = (bytes: number) => `${Math.ceil(bytes / 1e6)} MB`;

/** Browsers only ask for this after a click. */
function AllowPopups() {
  const [asking, setAsking] = useState(() => typeof Notification !== 'undefined' && Notification.permission === 'default');
  if (!asking) return null;
  return (
    <Tip
      icon="phone" title="Get a popup when someone calls" text="So you notice it in another tab or window."
      onPress={() => Notification.requestPermission().then(() => setAsking(false))}
    />
  );
}

/** Until the recovery code was opened once: losing the only device before that loses every message. */
const SaveCode = () => (
  <Tip icon="lock" title="Save your recovery code" text="Without it, your messages are lost if you lose this device." onPress={() => router.push('/recovery')} />
);

function Tip({ icon, title, text, onPress }: { icon: IconName; title: string; text: string; onPress: () => void }) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button" onPress={onPress}
      style={({ pressed }) => ({
        flexDirection: 'row', alignItems: 'center', gap: 14, marginHorizontal: 20, marginBottom: 10, marginTop: 4, padding: 16, borderRadius: 22,
        backgroundColor: c.card, opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} size={22} color={c.accent} />
      <View style={{ flex: 1 }}>
        <Text size={16} weight={600}>{title}</Text>
        <Text size={15} color={c.muted}>{text}</Text>
      </View>
    </Pressable>
  );
}
