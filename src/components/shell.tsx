import { usePathname } from 'expo-router';
import type { ReactNode } from 'react';
import { Pressable, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CallList } from '@/components/call-list';
import { ChatList } from '@/components/chat-list';
import { Icon } from '@/components/icon';
import { Ring } from '@/components/ticks';
import { Avatar, CountBadge, isHovered, Text } from '@/components/ui';
import { useChats } from '@/lib/chat';
import { goTo } from '@/lib/nav';
import { useLive } from '@/lib/session';
import { useColors, useWide } from '@/lib/theme';
import { api } from '../../convex/_generated/api';

const TABS = [
  { title: 'Chats', path: '/', icon: 'chat' },
  { title: 'Calls', path: '/calls', icon: 'phone' },
  { title: 'Settings', path: '/settings', icon: 'settings' },
] as const;

/** On a wide screen, puts the tabs and the list beside the open screen. A call takes the whole window. */
export function Shell({ children }: { children: ReactNode }) {
  const c = useColors();
  const path = usePathname();
  const side = useWide() && path !== '/call';
  return (
    <View style={{ flex: 1, flexDirection: 'row', backgroundColor: c.bg }}>
      {side ? <Side path={path} /> : null}
      <View style={{ flex: 1 }}>{children}</View>
    </View>
  );
}

function Side({ path }: { path: string }) {
  const c = useColors();
  const { top, bottom, left } = useSafeAreaInsets();
  const { conversations } = useChats();
  const me = useLive(api.users.me, {});
  const unread = conversations?.filter((x) => x.unread > 0).length ?? 0;
  const active = path === '/calls' || path === '/settings' ? path : '/';
  return (
    <>
      <View style={{ width: 88 + left, paddingLeft: left, paddingTop: top + 20, paddingBottom: bottom + 20, alignItems: 'center', backgroundColor: c.card, borderRightWidth: 1, borderColor: c.line }}>
        <Ring size={40} count={24} lit={24} length={6} on={c.accent} off={c.accent} />
        <View accessibilityRole="tablist" style={{ flex: 1, gap: 8, paddingTop: 32 }}>
          {TABS.map(({ title, path: to, icon }) => {
            const on = active === to;
            const count = to === '/' ? unread : 0;
            return (
              <Pressable
                key={to} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={count ? `${title}, ${count} unread` : title}
                onPress={() => goTo(to)}
                style={(state) => ({
                  width: 72, height: 64, borderRadius: 22, alignItems: 'center', justifyContent: 'center', gap: 3,
                  backgroundColor: on ? c.selected : isHovered(state) ? c.sunk : undefined, opacity: state.pressed ? 0.6 : 1,
                })}
              >
                <View>
                  <Icon name={icon} color={on ? c.accent : c.muted} filled={on} />
                  <CountBadge count={count} ring={on ? c.selected : c.card} />
                </View>
                <Text size={13} weight={on ? 600 : 500} color={on ? c.accent : c.muted} style={{ lineHeight: 17 }}>{title}</Text>
              </Pressable>
            );
          })}
        </View>
        <Pressable accessibilityRole="button" accessibilityLabel="Your profile" onPress={() => goTo('/settings')}>
          <Avatar name={me?.name ?? '?'} image={me?.avatar_url} size={44} />
        </Pressable>
      </View>
      {active === '/settings' ? null : (
        <View style={{ width: '32%', minWidth: 300, maxWidth: 400, borderRightWidth: 1, borderColor: c.line }}>
          {active === '/calls' ? <CallList /> : <ChatList />}
        </View>
      )}
    </>
  );
}
