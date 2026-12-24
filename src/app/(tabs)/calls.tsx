import { View } from 'react-native';
import { CallList } from '@/components/call-list';
import { Empty } from '@/components/ui';
import { useColors, useWide } from '@/lib/theme';

export default function Calls() {
  const c = useColors();
  if (!useWide()) return <CallList />;
  return (
    <View style={{ flex: 1, backgroundColor: c.bg }}>
      <Empty title="Your calls" message="Tap the phone or camera next to a name to call back." />
    </View>
  );
}
