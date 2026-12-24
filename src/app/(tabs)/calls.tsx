import { ActivityIndicator, FlatList, View } from 'react-native';
import { Avatar, Empty, IconButton, Row, TabTitle, Text } from '@/components/ui';
import { useCalls, type Call } from '@/lib/calls-context';
import { useChats } from '@/lib/chat';
import { duration, shortWhen } from '@/lib/format';
import { useLive, useMe } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { api } from '../../../convex/_generated/api';

function describe(call: Call, mine: boolean) {
  if (call.status === 'ringing') return 'Ringing';
  if (call.status === 'active') return 'In progress';
  if (call.status === 'declined') return 'Declined';
  if (call.status === 'missed') return mine ? 'No answer' : 'Missed';
  const length = call.answered_at && call.ended_at ? call.ended_at - call.answered_at : 0;
  return `${mine ? 'Outgoing' : 'Incoming'}, ${duration(length)}`;
}

export default function CallHistory() {
  const c = useColors();
  const me = useMe();
  const { conversations } = useChats();
  const { start, current } = useCalls();
  const calls = useLive(api.calls.mine, {});

  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <TabTitle>Calls</TabTitle>
      {!calls ? <ActivityIndicator style={{ flex: 1 }} color={c.accent} /> : (
        <FlatList
          contentContainerStyle={{ flexGrow: 1, paddingTop: 12 }}
          data={calls}
          keyExtractor={(x) => x.id}
          ListEmptyComponent={<Empty title="No calls yet" message="Open a chat and tap the phone or camera icon to call." />}
          renderItem={({ item }) => {
            const chat = conversations?.find((x) => x.id === item.conversation_id);
            const title = chat?.title ?? 'Unknown';
            const mine = item.caller_id === me;
            const missed = !mine && item.status === 'missed';
            const isGroup = chat?.kind === 'group';
            return (
              <Row
                left={<Avatar name={title} image={chat?.avatar_url} group={isGroup} />}
                title={title}
                subtitle={describe(item, mine)}
                subtitleColor={missed ? c.danger : undefined}
                right={
                  <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <Text size={13} color={c.muted}>{shortWhen(item.created_at)}</Text>
                    <IconButton
                      icon={item.video ? 'video' : 'phone'} color={c.accent}
                      label={`Call ${title}`}
                      disabled={!chat || !!current}
                      onPress={() => start({ conversationId: item.conversation_id, title, isGroup, video: item.video })}
                    />
                  </View>
                }
              />
            );
          }}
        />
      )}
    </View>
  );
}
