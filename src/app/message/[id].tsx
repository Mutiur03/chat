import { useLocalSearchParams } from 'expo-router';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusTicks } from '@/components/message-bubble';
import { Avatar, Card, Row, Text, Title } from '@/components/ui';
import { fullWhen } from '@/lib/format';
import { useLive } from '@/lib/session';
import { useColors } from '@/lib/theme';
import { api } from '../../../convex/_generated/api';

type Step = 'seen' | 'delivered' | 'sent';

/** When one of my messages was sent, delivered and seen, for each person. */
export default function MessageInfo() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const info = useLive(api.messages.receipts, { id });
  if (info === undefined) return <ActivityIndicator style={{ flex: 1, backgroundColor: c.bg }} color={c.accent} />;

  const when = (done: boolean, at: number | null) => (at ? fullWhen(at) : done ? 'Time not recorded' : 'Not yet');
  const line = (status: Step, title: string, text: string) => (
    <View key={title} accessible style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60, paddingHorizontal: 20, paddingVertical: 8 }}>
      <StatusTicks status={status} />
      <View>
        <Text weight={500}>{title}</Text>
        <Text size={15} color={c.muted}>{text}</Text>
      </View>
    </View>
  );
  const people = info?.people ?? [];
  const only = people.length === 1 ? people[0] : null;
  const groups = [
    { status: 'seen', title: 'Seen by', rows: people.filter((p) => p.seen) },
    { status: 'delivered', title: 'Delivered to', rows: people.filter((p) => p.delivered && !p.seen) },
    { status: 'sent', title: 'Not delivered yet', rows: people.filter((p) => !p.delivered) },
  ] as const;
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ gap: 14, paddingBottom: insets.bottom + 24, width: '100%', maxWidth: 520, alignSelf: 'center' }}>
      <Title>Message info</Title>
      {!info ? <Text color={c.muted} style={{ paddingHorizontal: 24 }}>This message is no longer here.</Text> : (
        <>
          {only ? (
            <Card>
              {line('seen', 'Seen', when(only.seen, only.seen_at))}
              {line('delivered', 'Delivered', when(only.delivered, only.delivered_at))}
              {line('sent', 'Sent', fullWhen(info.sent_at))}
            </Card>
          ) : (
            <>
              {groups.filter((g) => g.rows.length).map((g) => (
                <View key={g.title} style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 24 }}>
                    <StatusTicks status={g.status} />
                    <Text accessibilityRole="header" size={15} weight={600} color={c.muted}>{g.title}</Text>
                  </View>
                  <Card>
                    {g.rows.map((p) => (
                      <Row
                        key={p.user_id} tight title={p.name} left={<Avatar name={p.name} image={p.avatar_url} size={40} />}
                        subtitle={g.status === 'sent' ? undefined
                          : g.status === 'seen' && p.seen_at && p.delivered_at && p.delivered_at !== p.seen_at
                            ? `${fullWhen(p.seen_at)} · delivered ${fullWhen(p.delivered_at)}`
                            : when(true, g.status === 'seen' ? p.seen_at : p.delivered_at)}
                      />
                    ))}
                  </Card>
                </View>
              ))}
              <Card>{line('sent', 'Sent', fullWhen(info.sent_at))}</Card>
            </>
          )}
        </>
      )}
    </ScrollView>
  );
}
