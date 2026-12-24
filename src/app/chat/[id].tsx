import * as Clipboard from 'expo-clipboard';
import { router, Stack, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, FlatList, KeyboardAvoidingView, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Composer } from '@/components/composer';
import { MessageBubble, type Item } from '@/components/message-bubble';
import { Avatar, Button, IconButton, Text } from '@/components/ui';
import { convex, errorText } from '@/lib/backend';
import { useCalls } from '@/lib/calls-context';
import { useChats, useMembers, useMessages, useTyping, type ChatId } from '@/lib/chat';
import { choose, notice, type Choice } from '@/lib/dialogs';
import { dayLabel, lastSeen } from '@/lib/format';
import { discard, retry, useOutbox } from '@/lib/outbox';
import { setOpenConversation } from '@/lib/push';
import { useLive, useMe, useReady } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { api } from '../../../convex/_generated/api';

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: ChatId }>();
  return <ChatScreen key={id} id={id} />;
}

const RUN_MS = 5 * 60_000;

function useAppActive() {
  const [active, setActive] = useState(AppState.currentState !== 'background');
  useEffect(() => {
    const s = AppState.addEventListener('change', (state) => setActive(state === 'active'));
    return () => s.remove();
  }, []);
  return active;
}

function ChatScreen({ id }: { id: ChatId }) {
  const c = useColors();
  const me = useMe();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const { conversations, online, lastSeen: seenAt } = useChats();
  const conversation = conversations?.find((x) => x.id === id);
  const isGroup = conversation?.kind === 'group';
  const title = conversation?.title ?? 'Chat';
  const { messages, loadOlder } = useMessages(id);
  const members = useMembers(id);
  const ready = useReady();
  const { typing, sendTyping } = useTyping(id);
  const outbox = useOutbox();
  const { start, current } = useCalls();
  const focused = useIsFocused();
  const appActive = useAppActive();
  const watching = focused && appActive;

  // No notifications for a chat you are looking at, and everything in it counts as read.
  useEffect(() => {
    if (!watching) return;
    setOpenConversation(id);
    return () => setOpenConversation(null);
  }, [id, watching]);
  const newestFromOthers = messages.find((m) => m.sender_id !== me)?.id;
  useEffect(() => {
    if (watching && ready) convex.mutation(api.conversations.markRead, { conversation_id: id }).catch(() => {});
  }, [id, watching, ready, newestFromOthers]);

  const liveCall = useLive(api.calls.live, { conversation_id: id });

  const items = useMemo<Item[]>(() => {
    const sent = new Set(messages.map((m) => m.id));
    const pending = outbox.filter((p) => p.conversation_id === id && !sent.has(p.id)).reverse();
    return [
      ...pending.map((message): Item => ({ type: 'pending', message })),
      ...messages.map((message): Item => ({ type: 'sent', message })),
    ];
  }, [messages, outbox, id]);
  const names = useMemo(() => new Map(members.map((m) => [m.user_id, m.name])), [members]);
  // Read means every other person has seen it.
  const others = members.filter((m) => m.user_id !== me);
  const readUpTo = others.length ? Math.min(...others.map((m) => m.last_read_at)) : 0;
  const canSend = members.length === 0 || members.some((m) => m.user_id === me);

  const showOptions = useCallback((item: Item) => {
    if (item.type === 'pending') {
      if (!item.message.error) return;
      return choose('This message was not sent', [
        { text: 'Try again', icon: 'retry', onPress: () => retry(item.message.id) },
        { text: 'Delete', icon: 'trash', destructive: true, onPress: () => discard(item.message.id) },
      ]);
    }
    const m = item.message;
    if (m.deleted_at) return;
    const choices: Choice[] = [];
    if (m.body) choices.push({ text: 'Copy', icon: 'copy', onPress: () => void Clipboard.setStringAsync(m.body!) });
    if (m.sender_id === me) {
      choices.push({
        text: 'Delete for everyone', icon: 'trash', destructive: true,
        onPress: () => void convex.mutation(api.messages.remove, { id: m.id }).catch((e) => notice('Could not delete', errorText(e))),
      });
    }
    if (choices.length) choose(m.body ?? { image: 'Photo', voice: 'Voice message', file: m.media_name ?? 'File' }[m.kind as string] ?? 'Message', choices);
  }, [me]);

  const otherSeenAt = seenAt.get(conversation?.other_id ?? '');
  const typingNames = typing.map((x) => names.get(x) ?? 'Someone');
  const subtitle = typingNames.length
    ? isGroup ? `${typingNames.join(', ')} typing…` : 'typing…'
    : isGroup ? `${members.length} members`
    : conversation?.other_id && online.has(conversation.other_id) ? 'online'
    : otherSeenAt ? lastSeen(otherSeenAt) : '';
  const callable = !!conversation && canSend && (isGroup || !!conversation.other_id);
  const call = (video: boolean) => start({ conversationId: id, title, isGroup, video });

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen
        options={{
          title,
          headerTitleAlign: 'left',
          headerTitle: () => (
            <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${subtitle}. Open details`} onPress={() => router.push(`/info/${id}`)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 11, maxWidth: 220, minHeight: 44 }}>
              <Avatar name={title} image={conversation?.avatar_url} size={40} group={isGroup} />
              <View style={{ flexShrink: 1 }}>
                <Text numberOfLines={1} weight={600} style={{ lineHeight: 22 }}>{title}</Text>
                {subtitle ? <Text numberOfLines={1} size={14} color={typingNames.length || subtitle === 'online' ? c.accent : c.muted} style={{ lineHeight: 18 }}>{subtitle}</Text> : null}
              </View>
            </Pressable>
          ),
          headerRight: () => (
            <View style={{ flexDirection: 'row' }}>
              <IconButton icon="video" label="Video call" disabled={!callable || !!current} onPress={() => call(true)} />
              <IconButton icon="phone" label="Voice call" size={22} disabled={!callable || !!current} onPress={() => call(false)} />
            </View>
          ),
        }}
      />
      {liveCall && !current && callable ? (
        <View style={{ marginHorizontal: 16, marginTop: 4, padding: 4, paddingLeft: 20, borderRadius: 26, backgroundColor: c.mine, flexDirection: 'row', alignItems: 'center' }}>
          <Text size={16} weight={500} color={c.onMine} style={{ flex: 1 }}>Call in progress</Text>
          <Button kind="callLight" title="Join" style={{ minHeight: 44, paddingHorizontal: 20 }} onPress={() => call(false)} />
        </View>
      ) : null}
      <FlatList
        inverted
        data={items}
        keyExtractor={(x) => x.message.id}
        onEndReached={loadOlder}
        onEndReachedThreshold={0.5}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingVertical: 8 }}
        renderItem={({ item, index }) => {
          const m = item.message;
          const older = items[index + 1]?.message;
          const mine = item.type === 'pending' || item.message.sender_id === me;
          const newDay = !older || dayLabel(older.created_at) !== dayLabel(m.created_at);
          const senderId = item.type === 'sent' ? item.message.sender_id : me;
          const olderItem = items[index + 1];
          const sameSender = olderItem?.type === 'sent' && olderItem.message.sender_id === senderId && !newDay;
          const statusOf = (x: Item) =>
            x.type === 'pending' ? (x.message.error ? 'failed' : 'pending')
              : x.message.sender_id !== me ? null : x.message.created_at <= readUpTo ? 'read' : 'sent';
          const newer = items[index - 1];
          const last = !newer || (newer.type === 'pending' ? me : newer.message.sender_id) !== senderId
            || statusOf(newer) !== statusOf(item) || newer.message.created_at - m.created_at > RUN_MS
            || dayLabel(newer.message.created_at) !== dayLabel(m.created_at);
          return (
            <View>
              {newDay ? <Text size={13} color={c.muted} style={{ alignSelf: 'center', paddingVertical: 10 }}>{dayLabel(m.created_at)}</Text> : null}
              <MessageBubble
                item={item}
                mine={mine}
                sender={isGroup && !mine && !sameSender ? (names.get(senderId ?? '') ?? 'Former member') : null}
                status={statusOf(item)}
                last={last}
                onLongPress={showOptions}
              />
            </View>
          );
        }}
      />
      {canSend ? (
        <Composer conversationId={id} onTyping={sendTyping} bottomInset={insets.bottom} />
      ) : (
        <Text size={15} color={c.muted} style={{ textAlign: 'center', padding: 16, paddingBottom: insets.bottom + 16 }}>You are no longer in this group.</Text>
      )}
    </KeyboardAvoidingView>
  );
}
