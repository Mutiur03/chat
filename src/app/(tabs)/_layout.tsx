import { Tabs } from 'expo-router';
import type { ComponentProps } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CallPill } from '@/components/call-bar';
import { Icon, type IconName } from '@/components/icon';
import { CountBadge, Text } from '@/components/ui';
import { useChats } from '@/lib/chat';
import { useColors, useWide } from '@/lib/theme';

type BarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export default function TabsLayout() {
  const wide = useWide();
  return (
    <Tabs screenOptions={{ headerShown: false }} tabBar={(props) => (wide ? null : <Bar {...props} />)}>
      <Tabs.Screen name="index" options={{ title: 'Chats' }} />
      <Tabs.Screen name="calls" options={{ title: 'Calls' }} />
      <Tabs.Screen name="settings" options={{ title: 'Settings' }} />
    </Tabs>
  );
}

const ICONS: Record<string, IconName> = { index: 'chat', calls: 'phone', settings: 'settings' };

function Bar({ state, descriptors, emitter, navigateToTab }: BarProps) {
  const c = useColors();
  const { bottom } = useSafeAreaInsets();
  const { conversations } = useChats();
  const unread = conversations?.filter((x) => x.unread > 0).length ?? 0;
  return (
    <View style={{ paddingHorizontal: 16, paddingTop: 8, paddingBottom: Math.max(bottom, 16), backgroundColor: c.bg }}>
      <CallPill style={{ marginBottom: 8, width: '100%', maxWidth: 440, alignSelf: 'center' }} />
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: 'row', gap: 4, padding: 6, width: '100%', maxWidth: 440, alignSelf: 'center', borderRadius: 34,
          borderWidth: 1, borderColor: c.line, backgroundColor: c.card, boxShadow: '0 8px 24px rgba(9,16,18,0.08)',
        }}
      >
        {state.routes.map((route, index) => {
          const on = state.index === index;
          const title = descriptors[route.key].options.title ?? route.name;
          const count = route.name === 'index' ? unread : 0;
          return (
            <Pressable
              key={route.key}
              accessibilityRole="tab"
              accessibilityState={{ selected: on }}
              accessibilityLabel={count ? `${title}, ${count} unread` : title}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!on && !event.defaultPrevented) navigateToTab(route.key);
              }}
              style={({ pressed }) => ({
                flex: 1, minHeight: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', gap: 2,
                backgroundColor: on ? c.selected : undefined, opacity: pressed ? 0.6 : 1,
              })}
            >
              <View>
                <Icon name={ICONS[route.name]} color={on ? c.accent : c.muted} filled={on} />
                <CountBadge count={count} ring={on ? c.selected : c.card} />
              </View>
              <Text size={13} weight={on ? 600 : 500} color={on ? c.accent : c.muted} style={{ lineHeight: 17 }}>{title}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
