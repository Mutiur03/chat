import { router, usePathname } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/ui';
import { useCalls } from '@/lib/calls-context';
import { duration } from '@/lib/format';
import { call as look, useColors, useWide } from '@/lib/theme';

/** The way back to a call after leaving its screen, on a wide screen. */
export function CallBar() {
  const { current } = useCalls();
  const { top } = useSafeAreaInsets();
  const c = useColors();
  const wide = useWide();
  if (usePathname() === '/call' || !current || !wide) return null;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={() => router.navigate('/call')}
      style={{ backgroundColor: c.accent, paddingTop: top + 11, paddingBottom: 11, alignItems: 'center' }}
    >
      <Text size={15} weight={600} color={c.onAccent}>Return to call with {current.title}</Text>
    </Pressable>
  );
}

/** The same on a phone, where it sits inside the screen. */
export function CallPill({ style }: { style?: StyleProp<ViewStyle> }) {
  const { current } = useCalls();
  const c = useColors();
  const [now, setNow] = useState(() => Date.now());
  const since = current?.connectedAt;
  useEffect(() => {
    if (!since) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  if (!current) return null;
  const status = since ? duration(Math.max(0, now - since)) : current.phase === 'ringing' ? 'Ringing…' : 'Connecting…';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Return to call with ${current.title}`}
      onPress={() => router.navigate('/call')}
      style={({ pressed }) => [
        { padding: 4, paddingLeft: 20, borderRadius: 26, backgroundColor: c.mine, flexDirection: 'row', alignItems: 'center', gap: 12, opacity: pressed ? 0.8 : 1 },
        style,
      ]}
    >
      <Text numberOfLines={1} size={16} weight={500} color={c.onMine} style={{ flex: 1 }}>{current.title}</Text>
      <Text size={15} color={c.onMine} style={{ fontVariant: ['tabular-nums'] }}>{status}</Text>
      <View style={{ minHeight: 44, paddingHorizontal: 20, borderRadius: 22, justifyContent: 'center', backgroundColor: '#FFFFFF' }}>
        <Text size={16} weight={600} color={look.bg}>Return</Text>
      </View>
    </Pressable>
  );
}
