import { router } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CallMedia } from '@/components/call-media';
import type { CallMode } from '@/components/call-tiles';
import { Icon } from '@/components/icon';
import { Ring } from '@/components/ticks';
import { Avatar, IconButton, Text, type IconName } from '@/components/ui';
import { useCalls } from '@/lib/calls-context';
import { duration } from '@/lib/format';
import { call as look } from '@/lib/theme';

export default function CallScreen() {
  const insets = useSafeAreaInsets();
  const { current: call, hangUp, toggleMute, toggleCamera, flipCamera, toggleSpeaker } = useCalls();
  const [now, setNow] = useState(() => Date.now());
  const [mode, setMode] = useState<CallMode>('dial');
  const active = !!call;

  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));
  useEffect(() => {
    if (!active) close();
  }, [active]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!call) return <View style={{ flex: 1, backgroundColor: look.bg }} />;

  const connected = call.phase === 'connected';
  const elapsed = connected ? Math.max(0, now - (call.connectedAt ?? now)) : 0;
  const status = connected ? duration(elapsed) : call.phase === 'ringing' ? 'Ringing…' : 'Connecting…';
  const shown = connected ? mode : 'dial';
  const dial = call.cameraOn ? 220 : 300; // smaller, so your own camera does not cover it
  const onVideo = shown === 'video' ? look.plate : undefined;
  return (
    <View style={{ flex: 1, backgroundColor: look.bg }}>
      <StatusBar style="light" />
      {connected ? <CallMedia onMode={setMode} /> : null}
      {shown === 'dial' ? (
        <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', padding: 24, paddingBottom: insets.bottom + 150 }]}>
          <Ring size={dial} length={14} width={2} lit={connected ? (Math.round(elapsed / 1000) % 60) + 1 : 0} on={look.tickOn} off={look.tick}>
            <Avatar name={call.title} size={dial * 0.6} group={call.isGroup} onDark />
          </Ring>
          <Text accessibilityRole="header" numberOfLines={2} size={30} weight={500} color={look.text} style={{ marginTop: 28, textAlign: 'center', letterSpacing: -0.6 }}>{call.title}</Text>
          <Text accessibilityLiveRegion={connected ? 'none' : 'polite'} size={18} color={look.muted} style={styles.time}>{status}</Text>
        </View>
      ) : null}
      {shown === 'dial' && connected ? (
        <View style={{ position: 'absolute', top: insets.top + 20, left: 0, right: 0, flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6 }}>
          <Icon name="lock" size={14} color={look.muted} />
          <Text size={14} color={look.muted}>End-to-end encrypted</Text>
        </View>
      ) : null}
      <View style={{ position: 'absolute', top: insets.top + 8, left: 8, right: 8, flexDirection: 'row', alignItems: 'center' }}>
        <IconButton icon="down" label="Back to chats" color={look.text} back={onVideo} onPress={close} />
        <View style={{ flex: 1, alignItems: 'center' }}>
          {shown !== 'dial' ? (
            <View style={styles.title}>
              <Text accessibilityRole="header" numberOfLines={1} weight={600} color={look.text}>{call.title}</Text>
              <Text size={14} color={look.muted} style={styles.time}>{status}</Text>
            </View>
          ) : null}
        </View>
        {call.cameraOn ? <IconButton icon="flip" label="Flip camera" color={look.text} back={onVideo} onPress={flipCamera} /> : <View style={{ width: 44 }} />}
      </View>
      <View pointerEvents="box-none" style={{ position: 'absolute', left: 12, right: 12, bottom: insets.bottom + 12, alignItems: 'center', gap: 12 }}>
        {connected && call.weak ? (
          <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.weak}>
            <Text size={15} weight={600} color={look.text}>Weak connection</Text>
            <Text size={14} color={look.muted} style={{ textAlign: 'center' }}>
              {call.bluetooth ? 'Reconnecting… Switching off your Bluetooth headset may help.' : 'Reconnecting…'}
            </Text>
          </View>
        ) : connected && call.close ? (
          <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={styles.weak}>
            <Text size={15} weight={600} color={look.text}>Speaker turned down</Text>
            <Text size={14} color={look.muted} style={{ textAlign: 'center' }}>
              The phones seem to be close together, which makes an echo. Moved apart? Switch the speaker off and on.
            </Text>
          </View>
        ) : null}
        <View style={styles.panel}>
          {Platform.OS === 'web' ? null : <Control icon="speaker" label="Speaker" on={call.speaker} onPress={toggleSpeaker} />}
          <Control icon="micOff" label="Mute" on={call.muted} onPress={toggleMute} />
          <Control icon="video" label="Camera" on={call.cameraOn} onPress={toggleCamera} />
          <Control icon="phone" label="End call" danger onPress={hangUp} />
        </View>
      </View>
    </View>
  );
}

function Control({ icon, label, on, danger, onPress }: { icon: IconName; label: string; on?: boolean; danger?: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ selected: on }} onPress={onPress}
      style={({ pressed }) => ({ width: 76, alignItems: 'center', gap: 6, opacity: pressed ? 0.7 : 1 })}
    >
      <View style={[styles.control, { backgroundColor: danger ? look.end : on ? '#FFFFFF' : look.button }, danger && { transform: [{ rotate: '135deg' }] }]}>
        <Icon name={icon} size={26} color={on && !danger ? look.bg : '#FFFFFF'} />
      </View>
      <Text size={13} color="#E3EDEE" numberOfLines={1}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  time: { fontVariant: ['tabular-nums'] },
  title: { maxWidth: '92%', alignItems: 'center', paddingHorizontal: 20, paddingVertical: 6, borderRadius: 26, backgroundColor: look.plate },
  weak: { maxWidth: 400, alignItems: 'center', gap: 2, paddingHorizontal: 20, paddingVertical: 10, borderRadius: 22, backgroundColor: look.plate },
  control: { width: 58, height: 58, borderRadius: 29, alignItems: 'center', justifyContent: 'center' },
  // Always has its color: Android forgets the round corners when that comes later.
  panel: { width: '100%', maxWidth: 400, flexDirection: 'row', justifyContent: 'space-around', paddingTop: 16, paddingBottom: 12, paddingHorizontal: 8, borderRadius: 36, backgroundColor: look.plate },
});
