import * as Clipboard from 'expo-clipboard';
import { router, Stack, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppState, FlatList, KeyboardAvoidingView, Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CallPill } from '@/components/call-bar';
import { Composer } from '@/components/composer';
import { CallBubble, contentOf, MessageBubble, type Item } from '@/components/message-bubble';
import { Icon } from '@/components/icon';
import { Avatar, Button, IconButton, Text } from '@/components/ui';
import { convex, errorText } from '@/lib/backend';
import { useCalls, type Call } from '@/lib/calls-context';
import { useCallHistory, useChats, useMembers, useMessages, useTyping, type ChatId } from '@/lib/chat';
import { choose, notice, type Choice } from '@/lib/dialogs';
import { dayLabel, lastSeen } from '@/lib/format';
import { joinedOf, pinOf, readersOf, useKeys } from '@/lib/keys';
import { discard, retry, useOutbox } from '@/lib/outbox';
import { setOpenConversation } from '@/lib/push';
import { useLive, useMe, useReady } from '@/lib/session';
import { useColors, useWide } from '@/lib/theme';
import { api } from '../../../convex/_generated/api';

export default function Chat() {
  const { id } = useLocalSearchParams<{ id: ChatId }>();
  return <ChatScreen key={id} id={id} />;
}

/** A line of the chat. A call has the same three fields a message is placed by. */
type Place = { id: string; sender_id: string; created_at: number };
type Line = Item | { type: 'call'; call: Call; message: Place } | { type: 'note'; text: string; message: Place };
const RUN_MS = 5 * 60_000;

const openInfo = (id: string) => router.push({ pathname: '/message/[id]', params: { id } });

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
  const wide = useWide();
  const me = useMe();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const { conversations, online, lastSeen: seenAt } = useChats();
  const conversation = conversations?.find((x) => x.id === id);
  const isGroup = conversation?.kind === 'group';
  const title = conversation?.title ?? 'Chat';
  const { messages, complete, loadOlder } = useMessages(id);
  const calls = useCallHistory(id);
  const members = useMembers(id);
  const ready = useReady();
  const { typing, sendTyping } = useTyping(id);
  const outbox = useOutbox();
  const { start, current } = useCalls();
  useKeys();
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

  const items = useMemo<Line[]>(() => {
    const sent = new Set(messages.map((m) => m.id));
    const pending = outbox.filter((p) => p.conversation_id === id && !sent.has(p.id)).reverse();
    // Older calls wait until the messages around them are loaded.
    const from = complete ? 0 : (messages.at(-1)?.created_at ?? 0);
    const lines = [
      ...pending.map((message): Line => ({ type: 'pending', message })),
      ...[
        ...messages.map((message): Line => ({ type: 'sent', message })),
        ...calls.filter((x) => x.created_at >= from).map((call): Line => ({ type: 'call', call, message: { id: call.id, sender_id: call.caller_id, created_at: call.created_at } })),
      ].sort((a, b) => b.message.created_at - a.message.created_at),
    ];
    // Says from where on the chat is encrypted.
    const open = lines.findIndex((x) => x.type === 'sent' && x.message.kind !== 'sealed');
    const note = (text: string, created_at: number): Line => ({ type: 'note', text, message: { id: 'note', sender_id: '', created_at } });
    if (open > 0) lines.splice(open, 0, note('From here on, only the people in this chat can read messages and listen to calls. Not even we can.', lines[open].message.created_at));
    else if (open < 0 && complete) lines.push(note('Messages and calls are end-to-end encrypted. Only the people in this chat can read or listen to them, not even we can.', 0));
    return lines;
  }, [messages, complete, calls, outbox, id]);
  const names = useMemo(() => new Map(members.map((m) => [m.user_id, m.name])), [members]);
  // A tick counts once it is true for every other person.
  const others = members.filter((m) => m.user_id !== me);
  // Also those the server leaves out of its list: what counts is who has the key.
  const nameOf = (x: string) => names.get(x) ?? 'Someone who is not on the member list';
  const newCode = [...new Set([...others.map((m) => m.user_id), ...readersOf(id)])].find((x) => x !== me && pinOf(x)?.changed);
  const joined = joinedOf(id);
  const readUpTo = others.length ? Math.min(...others.map((m) => m.last_read_at)) : 0;
  const deliveredUpTo = others.length ? Math.min(...others.map((m) => m.last_delivered_at ?? 0)) : 0;
  // Missing in a copy saved by an older version of the app.
  const hasReceipts = others.some((m) => m.last_delivered_at !== undefined);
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
    const read = contentOf(id, item);
    const choices: Choice[] = [];
    if (read.body) choices.push({ text: 'Copy', icon: 'copy', onPress: () => void Clipboard.setStringAsync(read.body!) });
    if (m.sender_id === me) {
      if (hasReceipts) choices.push({ text: 'Message info', icon: 'info', onPress: () => openInfo(m.id) });
      choices.push({
        text: 'Delete for everyone', icon: 'trash', destructive: true,
        onPress: () => void convex.mutation(api.messages.remove, { id: m.id }).catch((e) => notice('Could not delete', errorText(e))),
      });
    }
    if (choices.length) choose(read.body ?? { image: 'Photo', voice: 'Voice message', file: read.name ?? 'File' }[read.kind as string] ?? 'Message', choices);
  }, [id, me, hasReceipts]);

  const otherSeenAt = seenAt.get(conversation?.other_id ?? '');
  const typingNames = typing.map((x) => names.get(x) ?? 'Someone');
  const subtitle = typingNames.length
    ? isGroup ? `${typingNames.join(', ')} typing…` : 'typing…'
    : isGroup ? `${members.length} members`
    : conversation?.other_id && online.has(conversation.other_id) ? 'online'
    : otherSeenAt ? lastSeen(otherSeenAt) : '';
  const callable = !!conversation && canSend && (isGroup || !!conversation.other_id);
  const call = (video: boolean) => start({ conversationId: id, title, isGroup, video });
  const callAgain = () => choose(`Call ${title}`, [
    { text: 'Voice call', icon: 'phone', onPress: () => void call(false) },
    { text: 'Video call', icon: 'video', onPress: () => void call(true) },
  ]);

  return (
    <KeyboardAvoidingView behavior="padding" keyboardVerticalOffset={headerHeight} style={{ flex: 1, backgroundColor: c.bg }}>
      <Stack.Screen
        options={{
          title,
          headerTitleAlign: 'left',
          // Beside the list there is nowhere to go back to.
          headerBackVisible: !wide,
          headerLeft: wide ? () => null : undefined,
          headerTitle: () => (
            <Pressable accessibilityRole="button" accessibilityLabel={`${title}, ${subtitle}. Open details`} onPress={() => router.push(`/info/${id}`)}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 11, maxWidth: wide ? 420 : 220, minHeight: 44 }}>
              <Avatar name={title} image={conversation?.avatar_key} size={40} group={isGroup} />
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
      {wide ? null : <CallPill style={{ marginHorizontal: 16, marginTop: 4 }} />}
      {liveCall && !current && callable ? (
        <View style={{ marginHorizontal: 16, marginTop: 4, padding: 4, paddingLeft: 20, borderRadius: 26, backgroundColor: c.mine, flexDirection: 'row', alignItems: 'center' }}>
          <Text size={16} weight={500} color={c.onMine} style={{ flex: 1 }}>Call in progress</Text>
          <Button kind="callLight" title="Join" style={{ minHeight: 44, paddingHorizontal: 20 }} onPress={() => call(false)} />
        </View>
      ) : null}
      {newCode ? (
        <Pressable
          accessibilityRole="button" onPress={() => router.push({ pathname: '/security/[id]', params: { id: newCode, name: nameOf(newCode) } })}
          style={{ marginHorizontal: 16, marginTop: 4, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 22, backgroundColor: c.card, flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <Icon name="lock" size={20} color={c.accent} />
          <Text size={15} style={{ flex: 1 }}>{names.has(newCode) ? `${names.get(newCode)}’s security code changed. Tap to check it.` : 'The security code of someone who is not on the member list changed. Tap to check it.'}</Text>
        </Pressable>
      ) : null}
      {joined.length ? (
        <Pressable
          accessibilityRole="button" onPress={() => router.push(`/info/${id}`)}
          style={{ marginHorizontal: 16, marginTop: 4, paddingVertical: 12, paddingHorizontal: 18, borderRadius: 22, backgroundColor: c.card, flexDirection: 'row', alignItems: 'center', gap: 12 }}
        >
          <Icon name="lock" size={20} color={c.accent} />
          <Text size={15} style={{ flex: 1 }}>{`${joined.map(nameOf).join(', ')} joined and can read new messages. Tap to see everyone.`}</Text>
        </Pressable>
      ) : null}
      <FlatList
        inverted
        data={items}
        keyExtractor={(x) => x.message.id}
        onEndReached={loadOlder}
        onEndReachedThreshold={0.5}
        keyboardDismissMode="interactive"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingVertical: 8, width: '100%', maxWidth: 860, alignSelf: 'center' }}
        renderItem={({ item, index }) => {
          const m = item.message;
          if (item.type === 'note') {
            return (
              <View style={{ alignSelf: 'center', alignItems: 'center', gap: 4, maxWidth: 300, paddingVertical: 14 }}>
                <Icon name="lock" size={16} color={c.muted} />
                <Text size={13} color={c.muted} style={{ textAlign: 'center' }}>{item.text}</Text>
              </View>
            );
          }
          const older = items[index + 1]?.message;
          const mine = item.type === 'pending' || item.message.sender_id === me;
          const newDay = !older || dayLabel(older.created_at) !== dayLabel(m.created_at);
          const senderId = item.type === 'pending' ? me : item.message.sender_id;
          const olderItem = items[index + 1];
          const sameSender = !!olderItem && olderItem.type !== 'pending' && olderItem.message.sender_id === senderId && !newDay;
          const statusOf = (x: Line) =>
            x.type === 'call' || x.type === 'note' ? null : x.type === 'pending' ? (x.message.error ? 'failed' : 'pending')
              : x.message.sender_id !== me ? null : x.message.created_at <= readUpTo ? 'seen' : x.message.created_at <= deliveredUpTo ? 'delivered' : 'sent';
          const newer = items[index - 1];
          const warningOf = (x: Line) => (x.type === 'sent' ? contentOf(id, x).warning : undefined);
          const last = !newer || newer.type === 'call' || (newer.type === 'pending' ? me : newer.message.sender_id) !== senderId
            || statusOf(newer) !== statusOf(item) || warningOf(newer) !== warningOf(item) || newer.message.created_at - m.created_at > RUN_MS
            || dayLabel(newer.message.created_at) !== dayLabel(m.created_at);
          const sender = isGroup && !mine && !sameSender ? (names.get(senderId ?? '') ?? 'Former member') : null;
          return (
            <View>
              {newDay ? <Text size={13} color={c.muted} style={{ alignSelf: 'center', paddingVertical: 10 }}>{dayLabel(m.created_at)}</Text> : null}
              {item.type === 'call' ? (
                <CallBubble call={item.call} mine={mine} sender={sender} onPress={callable && !current ? callAgain : undefined} />
              ) : (
                <MessageBubble conversationId={id} item={item} mine={mine} sender={sender} status={statusOf(item)} last={last} onLongPress={showOptions} onInfo={hasReceipts ? openInfo : undefined} />
              )}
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
