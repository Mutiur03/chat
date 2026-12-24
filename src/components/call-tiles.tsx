import { useEffect, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, Text } from '@/components/ui';
import { call, useWide } from '@/lib/theme';

/** dial: nobody to see yet, so the call screen shows its dial. video: one person fills the screen. group: a grid. */
export type CallMode = 'dial' | 'video' | 'group';
export type Person = { id: string; name: string; muted: boolean; video: ReactNode };

/** Where call video goes. `mine` is your own camera, or null while it is off. */
export function CallTiles({ people, mine, muted, onMode }: { people: Person[]; mine: ReactNode; muted: boolean; onMode: (mode: CallMode) => void }) {
  const wide = useWide();
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const mode = people.length > 1 ? 'group' : people[0]?.video ? 'video' : 'dial';
  useEffect(() => onMode(mode), [mode, onMode]);

  if (mode === 'group') {
    const all = [...people, { id: 'me', name: 'You', muted, video: mine }];
    // Three across when there is room, except four, which sit better two by two.
    const columns = wide && width > height && all.length !== 4 ? 3 : 2;
    const rows = Math.ceil(all.length / columns);
    const inLast = all.length % columns || columns;
    return (
      <View style={[StyleSheet.absoluteFill, { flexDirection: 'row', flexWrap: 'wrap', paddingHorizontal: 8, paddingTop: insets.top + 64, paddingBottom: insets.bottom + 136 }]}>
        {all.map((p, index) => (
          <View key={p.id} style={{ width: `${100 / (index >= all.length - inLast ? inLast : columns)}%`, height: `${100 / rows}%`, padding: 4 }}>
            <View style={{ flex: 1, borderRadius: 26, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: call.button }}>
              {p.video ?? <Avatar name={p.name} size={84} onDark />}
              <View style={{ position: 'absolute', left: 10, bottom: 10, maxWidth: '85%', paddingHorizontal: 12, paddingVertical: 5, borderRadius: 15, backgroundColor: call.plate }}>
                <Text numberOfLines={1} size={14} weight={500} color={call.text}>{p.name}{p.muted ? ' (muted)' : ''}</Text>
              </View>
            </View>
          </View>
        ))}
      </View>
    );
  }
  return (
    <View style={StyleSheet.absoluteFill}>
      {people[0]?.video}
      {mine ? (
        <View accessibilityLabel="Your camera" style={{ position: 'absolute', right: 16, top: insets.top + 68, ...(wide ? { width: 240, height: 160 } : { width: 104, height: 150 }), borderRadius: 22, overflow: 'hidden', backgroundColor: '#000' }}>
          {mine}
        </View>
      ) : null}
    </View>
  );
}
