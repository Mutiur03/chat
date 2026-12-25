import { useLocalSearchParams } from 'expo-router';
import { useEffect } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Text, Title } from '@/components/ui';
import { safetyNumber } from '@/lib/crypto';
import { changeSeen, isVerified, myPublicKey, pinOf, setVerified, useKeys } from '@/lib/keys';
import { useMe } from '@/lib/session';
import { useColors } from '@/lib/theme';

/** Lets two people check that nobody sits between them. */
export default function Security() {
  const c = useColors();
  const me = useMe();
  const insets = useSafeAreaInsets();
  const { id, name = 'this person' } = useLocalSearchParams<{ id: string; name?: string }>();
  useKeys();
  useEffect(() => changeSeen(id), [id]);
  const mine = myPublicKey();
  const theirs = pinOf(id)?.public_key;
  const verified = isVerified(id);
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ gap: 18, paddingBottom: insets.bottom + 24, width: '100%', maxWidth: 520, alignSelf: 'center' }}>
      <Title>Security code</Title>
      {!mine || !theirs ? (
        <Text color={c.muted} style={{ paddingHorizontal: 24 }}>{`There is no code yet. ${name} first has to open the newest version of the app.`}</Text>
      ) : (
        <>
          <Text color={c.muted} style={{ paddingHorizontal: 24 }}>
            {`Messages, files and calls with ${name} are end-to-end encrypted. To be sure that nobody is in between, open this screen on both phones and compare the numbers.`}
          </Text>
          <Card>
            <View accessible style={{ flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, paddingVertical: 14, rowGap: 10 }}>
              {safetyNumber({ user_id: me, public_key: mine }, { user_id: id, public_key: theirs }).map((part, i) => (
                <Text key={i} size={20} weight={600} style={{ width: '25%', textAlign: 'center', fontVariant: ['tabular-nums'] }}>{part}</Text>
              ))}
            </View>
          </Card>
          <Button style={{ marginHorizontal: 16 }} kind={verified ? 'plain' : 'primary'} title={verified ? 'Remove the check mark' : 'The numbers match'} onPress={() => setVerified(id, !verified)} />
          <Text size={15} color={c.muted} style={{ paddingHorizontal: 24 }}>
            {verified
              ? `You checked this code. The app will tell you if it ever changes.`
              : `The code changes when ${name} starts over without their recovery code. If they did not do that, do not trust the chat and ask them in person.`}
          </Text>
        </>
      )}
    </ScrollView>
  );
}
