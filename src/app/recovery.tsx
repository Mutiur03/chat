import * as Clipboard from 'expo-clipboard';
import { useEffect, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button, Card, Text, Title } from '@/components/ui';
import { markCodeSeen, recoveryCode } from '@/lib/keys';
import { useColors } from '@/lib/theme';

export default function Recovery() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [code] = useState(recoveryCode);
  const [copied, setCopied] = useState(false);
  useEffect(markCodeSeen, []);
  if (!code) return null;
  return (
    <ScrollView style={{ backgroundColor: c.bg }} contentContainerStyle={{ gap: 18, paddingBottom: insets.bottom + 24, width: '100%', maxWidth: 520, alignSelf: 'center' }}>
      <Title>Recovery code</Title>
      <Text color={c.muted} style={{ paddingHorizontal: 24 }}>
        Your messages are locked with a key that only your devices have. Type this code on a new phone or computer to read them there. You also need it after signing out.
      </Text>
      <Card>
        <View accessible accessibilityLabel={`Recovery code: ${code}`} style={{ flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 12, paddingVertical: 14, rowGap: 10 }}>
          {code.split(' ').map((part, i) => (
            <Text key={i} size={20} weight={600} style={{ width: '25%', textAlign: 'center', letterSpacing: 1, fontVariant: ['tabular-nums'] }}>{part}</Text>
          ))}
        </View>
      </Card>
      <Button style={{ marginHorizontal: 16 }} title={copied ? 'Copied' : 'Copy code'} onPress={() => void Clipboard.setStringAsync(code).then(() => setCopied(true))} />
      <Text size={15} color={c.muted} style={{ paddingHorizontal: 24 }}>
        Keep it somewhere safe, such as a password manager or on paper. Never send it to anyone: with this code and your password, they can read everything. We do not have it and cannot get it back for you.
      </Text>
    </ScrollView>
  );
}
