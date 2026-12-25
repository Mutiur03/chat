import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { PeoplePicker } from '@/components/people-picker';
import { Icon } from '@/components/icon';
import { Action, Avatar, Button, Card, ErrorText, Field, Row, Text, Title } from '@/components/ui';
import { convex, errorText } from '@/lib/backend';
import { useCalls } from '@/lib/calls-context';
import { useChats, useMembers, type ChatId } from '@/lib/chat';
import { choose, confirm, notice } from '@/lib/dialogs';
import { expectPeople, isVerified, joinedOf, joinedSeen, readersOf, useKeys } from '@/lib/keys';
import { useLive, useMe } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { api } from '../../../convex/_generated/api';

export default function Info() {
  const c = useColors();
  const me = useMe();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: ChatId }>();
  const { conversations, online } = useChats();
  const members = useMembers(id);
  const { start, current } = useCalls();
  useKeys();
  const conversation = conversations?.find((x) => x.id === id);
  const otherId = conversation?.other_id;
  const isGroup = conversation?.kind === 'group';
  const isAdmin = members.some((m) => m.user_id === me && m.role === 'admin');
  const blocked = useLive(api.users.isBlocked, { user_id: otherId ?? '' });
  const [adding, setAdding] = useState<string[] | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [report, setReport] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run(work: () => Promise<unknown>, then?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await work();
      then?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  const news = joinedOf(id).length > 0;
  useEffect(() => {
    if (news) joinedSeen(id);
  }, [id, news]);

  if (!conversation) return null;
  const strangers = members.length ? readersOf(id).filter((x) => !members.some((m) => m.user_id === x)) : [];

  if (adding) {
    return (
      <View style={{ flex: 1, backgroundColor: c.bg }}>
        <Stack.Screen options={{ title: 'Add people' }} />
        <PeoplePicker
          header={<Title>Add people</Title>}
          selected={adding} exclude={members.map((m) => m.user_id)}
          onToggle={(x) => setAdding(adding.includes(x) ? adding.filter((y) => y !== x) : [...adding, x])}
        />
        <View style={{ paddingHorizontal: 24, paddingTop: 16, paddingBottom: insets.bottom + 8, gap: 4, borderTopWidth: 1, borderColor: c.line, width: '100%', maxWidth: 560, alignSelf: 'center' }}>
          <ErrorText>{error}</ErrorText>
          <Button title="Add" busy={busy} disabled={!adding.length} onPress={() => run(() => convex.mutation(api.conversations.addMembers, { conversation_id: id, user_ids: adding }), () => {
            expectPeople(id, adding, false);
            setAdding(null);
          })} />
          <Button kind="plain" title="Cancel" onPress={() => setAdding(null)} />
        </View>
      </View>
    );
  }

  const subtitle = isGroup ? `${members.length} members` : otherId && online.has(otherId) ? 'online' : null;
  const callable = !current && !blocked && (isGroup ? members.some((m) => m.user_id === me) : !!otherId);
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ gap: 14, paddingBottom: insets.bottom + 24, width: '100%', maxWidth: 520, alignSelf: 'center' }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: 'Details' }} />
      <View style={{ alignItems: 'center', paddingHorizontal: 24, paddingBottom: 10 }}>
        <Avatar name={conversation.title} image={conversation.avatar_key} size={104} group={isGroup} />
        <Text accessibilityRole="header" size={28} weight={500} style={{ textAlign: 'center', marginTop: 16, lineHeight: 36, letterSpacing: -0.7 }}>{conversation.title}</Text>
        {subtitle ? <Text size={16} color={c.muted}>{subtitle}</Text> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 16 }}>
        {[false, true].map((video) => (
          <Pressable
            key={String(video)} accessibilityRole="button" accessibilityState={{ disabled: !callable }} disabled={!callable}
            onPress={() => start({ conversationId: id, title: conversation.title, isGroup, video })}
            style={({ pressed }) => ({
              flex: 1, minHeight: 76, borderRadius: 22, gap: 6, alignItems: 'center', justifyContent: 'center',
              backgroundColor: c.card, opacity: callable ? (pressed ? 0.7 : 1) : 0.45,
            })}
          >
            <Icon name={video ? 'video' : 'phone'} size={22} color={c.accent} />
            <Text size={15} weight={600} color={c.accent}>{video ? 'Video call' : 'Voice call'}</Text>
          </Pressable>
        ))}
      </View>
      {error ? <View style={{ paddingHorizontal: 32 }}><ErrorText>{error}</ErrorText></View> : null}

      {isGroup && isAdmin ? (
        <>
          <Card><Field inCard label="Group name" value={name ?? conversation.title} onChangeText={setName} maxLength={80} /></Card>
          {name !== null && name.trim() !== conversation.title ? (
            <Button
              style={{ marginHorizontal: 16 }} title="Save name" busy={busy} disabled={!name.trim()}
              onPress={() => run(() => convex.mutation(api.conversations.rename, { conversation_id: id, title: name }), () => setName(null))}
            />
          ) : null}
        </>
      ) : null}
      {isGroup ? (
        <Card>
          {isAdmin ? <Action icon="add" title="Add people" color={c.accent} onPress={() => setAdding([])} /> : null}
          {members.map((m) => (
            <Row
              key={m.user_id}
              left={<Avatar name={m.name} image={m.avatar_key} size={40} online={online.has(m.user_id)} />}
              title={m.user_id === me ? `${m.name} (you)` : m.name}
              subtitle={m.public_key ? undefined : 'Cannot read new messages before updating the app'}
              tight
              right={m.role === 'admin' ? <Text size={15} color={c.muted}>Admin</Text> : null}
              onPress={m.user_id === me ? undefined : () => choose(m.name, [
                {
                  text: 'Message', icon: 'chat',
                  onPress: () => run(async () => {
                    const dm = await convex.mutation(api.conversations.createDm, { other: m.user_id });
                    expectPeople(dm, [m.user_id], true);
                    router.dismissTo('/');
                    router.push(`/chat/${dm}`);
                  }),
                },
                { text: 'Security code', icon: 'lock', onPress: () => router.push({ pathname: '/security/[id]', params: { id: m.user_id, name: m.name } }) },
                ...(isAdmin ? [{ text: 'Remove from group', icon: 'block' as const, destructive: true, onPress: () => void run(() => convex.mutation(api.conversations.removeMember, { conversation_id: id, user_id: m.user_id })) }] : []),
              ])}
            />
          ))}
          {strangers.length ? (
            <Text size={15} color={c.danger} style={{ paddingHorizontal: 20, paddingVertical: 12 }}>
              {`${strangers.length === 1 ? 'One person' : `${strangers.length} people`} not on this list can still read this chat. After someone leaves, that ends with the next message. If it does not, do not trust this chat.`}
            </Text>
          ) : null}
        </Card>
      ) : null}

      <Card>
        {!isGroup && otherId ? (
          <Action
            icon="lock" title={isVerified(otherId) ? 'Security code, checked' : 'Security code'}
            onPress={() => router.push({ pathname: '/security/[id]', params: { id: otherId, name: conversation.title } })}
          />
        ) : null}
        {!isGroup && otherId ? (
          <Action
            icon="block" color={blocked ? undefined : c.danger} title={blocked ? 'Unblock' : 'Block'} disabled={busy}
            onPress={() => blocked
              ? run(() => convex.mutation(api.users.block, { user_id: otherId, blocked: false }))
              : confirm(`Block ${conversation.title}?`, 'Neither of you can message or call the other in this chat.', 'Block', () =>
                  run(() => convex.mutation(api.users.block, { user_id: otherId, blocked: true })))}
          />
        ) : null}
        {report === null ? <Action icon="flag" color={c.danger} title="Report" onPress={() => setReport('')} /> : null}
        {isGroup ? (
          <Action
            icon="leave" color={c.danger} title="Leave group" disabled={busy}
            onPress={() => confirm('Leave this group?', 'You will stop getting its messages.', 'Leave', () =>
              run(() => convex.mutation(api.conversations.removeMember, { conversation_id: id, user_id: me }), () => router.dismissTo('/')))}
          />
        ) : null}
      </Card>

      {report === null ? null : (
        <View style={{ padding: 24, gap: 16 }}>
          <Field label="What is wrong?" value={report} onChangeText={setReport} multiline maxLength={1000} />
          <Button
            title="Send report" busy={busy} disabled={!report.trim()}
            onPress={() => run(() => convex.mutation(api.conversations.report, { conversation_id: id, reported_id: otherId ?? undefined, reason: report }), () => {
              setReport(null);
              notice('Report sent', 'Thank you. We will look into it.');
            })}
          />
          <Button kind="plain" title="Cancel" onPress={() => setReport(null)} />
        </View>
      )}
    </ScrollView>
  );
}
