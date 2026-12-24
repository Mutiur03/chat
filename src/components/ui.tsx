import { Image } from 'expo-image';
import { useState, type ReactNode } from 'react';
import {
  ActivityIndicator, Platform, Pressable, Text as NativeText, StyleSheet, TextInput, View, type StyleProp, type TextInputProps, type TextProps, type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon, type IconName } from '@/components/icon';
import { Ring } from '@/components/ticks';
import { call, font, useColors } from '@/lib/theme';

export type { IconName };

/** Browsers draw a box around a focused input; ours show focus with the line and the cursor. */
export const noOutline = Platform.OS === 'web' ? ({ outlineStyle: 'none' } as object) : null;

/** Each weight is its own font file, so set `weight` here and never `fontWeight` in a style. */
export function Text({ size = 17, weight = 400, color, style, ...props }: TextProps & { size?: number; weight?: keyof typeof font; color?: string }) {
  const c = useColors();
  return <NativeText {...props} style={[{ color: color ?? c.text, fontSize: size, lineHeight: Math.round(size * 1.4), fontFamily: font[weight] }, style]} />;
}

/** The large heading at the top of a screen. */
export function Title({ children, right, top = 0 }: { children: string; right?: ReactNode; top?: number }) {
  return (
    <View style={[styles.title, { paddingTop: top }]}>
      <Text accessibilityRole="header" size={36} weight={500} style={{ flex: 1, lineHeight: 44, letterSpacing: -1 }}>{children}</Text>
      {right}
    </View>
  );
}

export function TabTitle(props: { children: string; right?: ReactNode }) {
  return <Title top={useSafeAreaInsets().top + 14} {...props} />;
}

export function Avatar({ name, image, size = 52, group, online, onDark }: {
  name: string; image?: string | null; size?: number; group?: boolean; online?: boolean; onDark?: boolean;
}) {
  const c = useColors();
  const tones = onDark ? call.tones : c.tones;
  const [back, front] = tones[[...name].reduce((n, x) => n + x.charCodeAt(0), 0) % tones.length];
  const shape = { width: size, height: size, borderRadius: group ? size * 0.32 : size / 2 };
  const initials = name.trim().split(/\s+/).slice(0, size >= 44 ? 2 : 1).map((word) => [...word][0] ?? '').join('').toUpperCase();
  return (
    <View style={shape}>
      <View style={[shape, styles.center, { backgroundColor: back }]}>
        {group ? <Icon name="people" size={size * 0.44} color={front} /> : (
          <Text size={size * 0.34} weight={500} color={front} allowFontScaling={false}>{initials || '?'}</Text>
        )}
        {image ? <Image source={{ uri: image }} style={[StyleSheet.absoluteFill, shape]} /> : null}
      </View>
      {online ? <View accessibilityLabel="Online" style={[styles.dot, { backgroundColor: c.accent, borderColor: c.bg }]} /> : null}
    </View>
  );
}

export function Button({ title, onPress, busy, disabled, kind = 'primary', style }: {
  title: string; onPress: () => void; busy?: boolean; disabled?: boolean; kind?: 'primary' | 'plain' | 'callLight' | 'callDark'; style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  const [back, front] = {
    primary: [c.accent, c.onAccent], plain: ['transparent', c.text], callLight: ['#FFFFFF', call.bg], callDark: [call.button, call.text],
  }[kind];
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled || busy, busy }}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => [styles.button, { backgroundColor: back, opacity: disabled ? 0.45 : pressed ? 0.75 : 1 }, style]}
    >
      {busy ? <ActivityIndicator color={front} /> : <Text size={16} weight={600} color={front}>{title}</Text>}
    </Pressable>
  );
}

export function IconButton({ icon, label, onPress, color, back, size = 24, disabled }: {
  icon: IconName; label: string; onPress: () => void; color?: string; back?: string; size?: number; disabled?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={4}
      onPress={onPress}
      style={({ pressed }) => [styles.iconButton, { backgroundColor: back, opacity: disabled ? 0.4 : pressed ? 0.5 : 1 }]}
    >
      <Icon name={icon} size={size} color={color ?? c.text} />
    </Pressable>
  );
}

/** Underlined on a plain background, or without the line inside a Card. */
export function Field({ label, inCard, ...props }: TextInputProps & { label: string; inCard?: boolean }) {
  const c = useColors();
  const [focused, setFocused] = useState(false);
  return (
    <View style={inCard ? { paddingHorizontal: 20, paddingVertical: 10 } : { borderBottomWidth: focused ? 2 : 1, borderColor: focused ? c.accent : c.muted, paddingBottom: focused ? 3 : 4 }}>
      <Text size={14} color={focused ? c.accent : c.muted}>{label}</Text>
      <TextInput
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        accessibilityLabel={label}
        placeholderTextColor={c.muted}
        {...props}
        style={{ ...noOutline, minHeight: 40, paddingHorizontal: 0, paddingVertical: 6, fontSize: 18, fontFamily: font[500], color: c.text }}
      />
    </View>
  );
}

export function SearchField({ label, value, onChangeText }: { label: string; value: string; onChangeText: (text: string) => void }) {
  const c = useColors();
  return (
    <View style={[styles.search, { backgroundColor: c.sunk }]}>
      <Icon name="search" size={20} color={c.muted} />
      <TextInput
        accessibilityLabel={label} placeholder={label} placeholderTextColor={c.muted} value={value} onChangeText={onChangeText} autoCorrect={false}
        style={{ ...noOutline, flex: 1, minHeight: 46, paddingVertical: 0, fontSize: 16, fontFamily: font[400], color: c.text }}
      />
    </View>
  );
}

export function Card({ children }: { children: ReactNode }) {
  const c = useColors();
  return <View style={{ marginHorizontal: 16, paddingVertical: 4, borderRadius: 22, overflow: 'hidden', backgroundColor: c.card }}>{children}</View>;
}

/** One line in a Card or a sheet. */
export function Action({ icon, title, color, disabled, onPress }: {
  icon?: IconName; title: string; color?: string; disabled?: boolean; onPress: () => void;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.action, { opacity: disabled ? 0.45 : 1 }, pressed && { backgroundColor: c.sunk }]}
    >
      {icon ? <Icon name={icon} size={22} color={color ?? c.text} /> : null}
      <Text weight={500} color={color} style={{ flex: 1 }}>{title}</Text>
    </Pressable>
  );
}

export function Row({ left, title, subtitle, subtitleColor, right, onPress, bold, tight }: {
  left?: ReactNode; title: string; subtitle?: string; subtitleColor?: string; right?: ReactNode; onPress?: () => void; bold?: boolean; tight?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole={onPress ? 'button' : undefined}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => [styles.row, tight && { minHeight: 60, paddingLeft: 16 }, pressed && { backgroundColor: c.sunk }]}
    >
      {left}
      <View style={{ flex: 1, gap: 1 }}>
        <Text numberOfLines={1} weight={tight ? 500 : 600}>{title}</Text>
        {subtitle ? <Text numberOfLines={1} size={15} weight={bold ? 500 : 400} color={subtitleColor ?? (bold ? c.text : c.muted)}>{subtitle}</Text> : null}
      </View>
      {right}
    </Pressable>
  );
}

export function Empty({ title, message, children }: { title: string; message: string; children?: ReactNode }) {
  const c = useColors();
  return (
    <View style={styles.empty}>
      <Ring size={132} length={12} on={c.accent} off={c.tick} />
      <Text size={24} weight={500} style={{ textAlign: 'center', marginTop: 24, letterSpacing: -0.5 }}>{title}</Text>
      <Text color={c.muted} style={{ textAlign: 'center', maxWidth: 270, marginBottom: 20 }}>{message}</Text>
      {children}
    </View>
  );
}

export function ErrorText({ children }: { children: string | null }) {
  const c = useColors();
  return children ? <Text accessibilityRole="alert" size={15} color={c.danger}>{children}</Text> : null;
}

const styles = StyleSheet.create({
  title: { flexDirection: 'row', alignItems: 'center', paddingLeft: 24, paddingRight: 12, minHeight: 48 },
  center: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  dot: { position: 'absolute', right: -1, bottom: -1, width: 16, height: 16, borderRadius: 8, borderWidth: 2.5 },
  button: { minHeight: 54, borderRadius: 27, paddingHorizontal: 28, alignItems: 'center', justifyContent: 'center' },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  search: { flexDirection: 'row', alignItems: 'center', gap: 10, marginHorizontal: 20, marginTop: 14, marginBottom: 10, paddingHorizontal: 16, borderRadius: 23 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 54, paddingHorizontal: 20, paddingVertical: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingLeft: 24, paddingRight: 20, paddingVertical: 10, minHeight: 76 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 6 },
});
