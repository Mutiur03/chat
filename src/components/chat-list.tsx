import { router, usePathname } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { StatusTicks } from '@/components/message-bubble';
import { Avatar, Button, Empty, IconButton, Row, SearchField, TabTitle, Text } from '@/components/ui';
import { callTitle } from '@/lib/calls-context';
import { useChats, type Conversation } from '@/lib/chat';
import { shortWhen } from '@/lib/format';
import { useMe } from '@/lib/session';
import { goTo } from '@/lib/nav';
import { useColors, useWide } from '@/lib/theme';

const LABELS: Record<string, string> = { image: 'Photo', voice: 'Voice message', file: 'File' };
function preview(x: Conversation, me: string) {
  if (x.last_call) return callTitle(x.last_call, x.last_call.caller_id === me);
  if (!x.last_kind) return 'No messages yet';
  const text = x.last_deleted ? 'Message deleted' : (LABELS[x.last_kind] ?? x.last_body ?? '');
  return x.last_sender_id === me && !x.last_status ? `You: ${text}` : text;
}

export function ChatList() {
  const c = useColors();
  const wide = useWide();
  const path = usePathname();
  const me = useMe();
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
            conversations.length ? <SearchField label="Search chats" value={search} onChangeText={setSearch} /> : undefined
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
              left={<Avatar name={item.title} image={item.avatar_url} group={item.kind === 'group'} online={!!item.other_id && online.has(item.other_id)} />}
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
