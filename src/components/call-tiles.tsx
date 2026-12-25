import { useEffect, useState, type ReactNode } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Avatar, Text } from '@/components/ui';
import { call, useWide } from '@/lib/theme';

/** dial: nobody to see yet, so the call screen shows its dial. video: one person fills the screen. group: a grid. */
export type CallMode = 'dial' | 'video' | 'group';
export type Person = { id: string; name: string; muted: boolean; video: ReactNode };

/** The whole picture when it lies across the screen, or cropping would leave a small part of it. */
export function useFit(whole?: boolean) {
  const { width, height } = useWindowDimensions();
  const [picture, setPicture] = useState<{ width: number; height: number } | null>(null);
  const across = !!picture && picture.width > picture.height !== width > height;
  return [whole && across ? 'contain' : 'cover', setPicture] as const;
}

/**
 * Rounds the corners of the video before it. Android shows video on a layer that no view can clip, so this
 * covers the corners instead. `width` has to be at least 0.42 of `radius` to reach them.
 */
const Corners = ({ radius, width, color }: { radius: number; width: number; color: string }) => (
  <View pointerEvents="none" style={{ position: 'absolute', top: -width, right: -width, bottom: -width, left: -width, borderWidth: width, borderRadius: radius + width, borderColor: color }} />
);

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
            <View style={{ flex: 1, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: call.button }}>
              {p.video ?? <Avatar name={p.name} size={84} onDark />}
              {p.video ? <Corners radius={18} width={8} color={call.bg} /> : null}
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
        <View accessibilityLabel="Your camera" style={{ position: 'absolute', right: 20, top: insets.top + 76, ...(wide ? { width: 240, height: 160 } : { width: 104, height: 150 }), borderRadius: 12 }}>
          {mine}
          <Corners radius={12} width={6} color="#1B3A40" />
        </View>
      ) : null}
    </View>
  );
}
