import { router, usePathname } from 'expo-router';
import { Pressable } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Text } from '@/components/ui';
import { useCalls } from '@/lib/calls-context';
import { useColors } from '@/lib/theme';

/** The way back to a call after leaving its screen. */
export function CallBar() {
  const { current } = useCalls();
  const { top } = useSafeAreaInsets();
  const c = useColors();
  if (usePathname() === '/call' || !current) return null;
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
