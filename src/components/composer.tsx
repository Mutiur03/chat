import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { BackHandler, Keyboard, Platform, Pressable, TextInput, useWindowDimensions, View } from 'react-native';
import Animated, { cubicBezier, useReducedMotion } from 'react-native-reanimated';
import { Icon, type IconName } from '@/components/icon';
import { Ruler } from '@/components/ticks';
import { IconButton, isHovered, noOutline, Text } from '@/components/ui';
import { errorText } from '@/lib/backend';
import { useCalls } from '@/lib/calls-context';
import type { ChatId } from '@/lib/chat';
import { notice } from '@/lib/dialogs';
import { duration } from '@/lib/format';
import { pickDocument, pickImage, type LocalFile } from '@/lib/media';
import { enqueue, type Kind } from '@/lib/outbox';
import { font, useColors } from '@/lib/theme';

/** Starts fast, goes slightly past its end and settles. */
const SPRING = cubicBezier(0.3, 1.35, 0.5, 1);

export function Composer({ conversationId, onTyping, bottomInset }: {
  conversationId: ChatId; onTyping: (typing: boolean) => void; bottomInset: number;
}) {
  const c = useColors();
  const { current: call } = useCalls();
  const [text, setText] = useState('');
  const recorder = useAudioRecorder(RecordingPresets.HIGH_QUALITY);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const recording = useRef(false);
  const [attaching, setAttaching] = useState(false);
  const still = useReducedMotion();

  useEffect(() => {
    if (!attaching) return;
    const close = () => {
      setAttaching(false);
      return true;
    };
    if (Platform.OS === 'web') {
      const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close();
      window.addEventListener('keydown', onKey);
      return () => window.removeEventListener('keydown', onKey);
    }
    const back = BackHandler.addEventListener('hardwareBackPress', close);
    return () => back.remove();
  }, [attaching]);

  useEffect(() => {
    if (startedAt === null) return;
    const timer = setInterval(() => setElapsed(Date.now() - startedAt), 250);
    return () => clearInterval(timer);
  }, [startedAt]);

  const send = (kind: Kind, body: string | null, file?: LocalFile) =>
    enqueue({ id: randomUUID(), conversation_id: conversationId, kind, body, file, created_at: Date.now() });

  function sendText() {
    const body = text.trim();
    if (!body) return;
    send('text', body);
    setText('');
    onTyping(false);
  }

  const attach = async (pick: () => Promise<LocalFile | null>, kind: Kind) => {
    setAttaching(false);
    try {
      const file = await pick();
      if (file) send(kind, null, file);
    } catch (e) {
      notice('Could not attach', errorText(e));
    }
  };

  async function record() {
    if (recording.current) return;
    setAttaching(false);
    recording.current = true;
    try {
      if (!(await requestRecordingPermissionsAsync()).granted) throw new Error('Allow microphone access in Settings to record.');
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      await recorder.prepareToRecordAsync();
      recorder.record();
      setElapsed(0);
      setStartedAt(Date.now());
    } catch (e) {
      recording.current = false;
      notice('Could not record', errorText(e));
    }
  }

  async function finish(keep: boolean) {
    const durationMs = startedAt ? Date.now() - startedAt : 0;
    setStartedAt(null);
    try {
      await recorder.stop();
      await setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
      if (!keep || !recorder.uri) return;
      const web = Platform.OS === 'web';
      send('voice', null, { uri: recorder.uri, name: web ? 'voice.webm' : 'voice.m4a', mime: web ? 'audio/webm' : 'audio/mp4', durationMs });
    } catch (e) {
      notice('Could not save recording', errorText(e));
    } finally {
      recording.current = false;
    }
  }

  const bar = {
    flexDirection: 'row' as const, alignItems: 'flex-end' as const, gap: 4, paddingHorizontal: 12, paddingTop: 8, paddingBottom: bottomInset + 8,
    width: '100%' as const, maxWidth: 860, alignSelf: 'center' as const,
  };
  const pill = { flex: 1, minHeight: 46, borderRadius: 23, flexDirection: 'row' as const, backgroundColor: c.card };
  if (startedAt !== null) {
    return (
      <View style={bar}>
        <IconButton icon="trash" label="Discard recording" color={c.danger} onPress={() => finish(false)} />
        <View accessible accessibilityLabel={`Recording, ${duration(elapsed)}`} style={[pill, { alignItems: 'center', gap: 12, paddingHorizontal: 18, overflow: 'hidden' }]}>
          <Text weight={500} style={{ fontVariant: ['tabular-nums'] }}>{duration(elapsed)}</Text>
          <Ruler lit={(Math.round(elapsed / 1000) % 31) + 1} on={c.accent} off={c.line} />
        </View>
        <IconButton icon="send" label="Send voice message" color={c.onAccent} back={c.accent} onPress={() => finish(true)} />
      </View>
    );
  }
  return (
    <View>
      <AttachMenu open={attaching} onClose={() => setAttaching(false)}>
        <Source at={0} open={attaching} icon="image" title="Photos" onPress={() => attach(() => pickImage('library'), 'image')} />
        <Source at={1} open={attaching} icon="camera" title="Camera" onPress={() => attach(() => pickImage('camera'), 'image')} disabled={!!call} />
        <Source at={2} open={attaching} icon="file" title="File" onPress={() => attach(pickDocument, 'file')} />
      </AttachMenu>
      <View style={bar}>
        {/* The plus turns into a cross. */}
        <Animated.View style={{ transform: [{ rotate: attaching ? '45deg' : '0deg' }], transitionProperty: 'transform', transitionDuration: still ? 0 : 260, transitionTimingFunction: SPRING }}>
          <IconButton
            icon="add" label={attaching ? 'Close attach menu' : 'Attach'} back={attaching ? c.selected : undefined}
            onPress={() => {
              Keyboard.dismiss();
              setAttaching(!attaching);
            }}
          />
        </Animated.View>
      <View style={[pill, { alignItems: 'flex-end', paddingRight: 4 }]}>
        <TextInput
          accessibilityLabel="Message" placeholder="Message" placeholderTextColor={c.muted} multiline rows={1} maxLength={4000} value={text}
          onFocus={() => setAttaching(false)}
          onChangeText={(value) => {
            setText(value);
            onTyping(value.length > 0);
          }}
          // A hardware keyboard sends on Enter; on phones the return key adds a line.
          onKeyPress={(e) => {
            if (Platform.OS !== 'web' || e.nativeEvent.key !== 'Enter' || (e as unknown as KeyboardEvent).shiftKey) return;
            e.preventDefault();
            sendText();
          }}
          style={{
            ...noOutline, flex: 1, minHeight: 46, maxHeight: 140, borderRadius: 23, paddingLeft: 18, paddingRight: 8, paddingTop: 12, paddingBottom: 12,
            fontSize: 17, fontFamily: font[400], color: c.text,
          }}
        />
        {text.trim() ? null : (
          <IconButton icon="camera" label="Take photo" size={22} color={c.muted} onPress={() => attach(() => pickImage('camera'), 'image')} disabled={!!call} />
        )}
      </View>
      {text.trim() ? (
        <IconButton icon="send" label="Send" color={c.onAccent} back={c.accent} onPress={sendText} />
      ) : (
        <IconButton icon="mic" label="Record voice message" onPress={record} disabled={!!call} />
      )}
    </View>
    </View>
  );
}

/** Floats over the chat, growing out of the plus button. Stays mounted, so that closing can be animated too. */
function AttachMenu({ open, onClose, children }: { open: boolean; onClose: () => void; children: ReactNode }) {
  const c = useColors();
  const still = useReducedMotion();
  const { width, height } = useWindowDimensions();
  return (
    <>
      {open ? (
        <Pressable
          accessibilityElementsHidden importantForAccessibility="no" aria-hidden focusable={false} onPress={onClose}
          style={{ position: 'absolute', bottom: '100%', left: 0, right: 0, height }}
        />
      ) : null}
      <View pointerEvents="box-none" style={{ position: 'absolute', bottom: '100%', left: 0, right: 0, maxWidth: 860, marginHorizontal: 'auto', paddingHorizontal: 12 }}>
        <Animated.View
          pointerEvents={open ? 'auto' : 'none'} accessibilityElementsHidden={!open} importantForAccessibility={open ? 'auto' : 'no-hide-descendants'} aria-hidden={!open}
          style={{
            flexDirection: 'row', width: Math.min(width - 24, 340), padding: 8, borderRadius: 30, borderWidth: 1, borderColor: c.line, backgroundColor: c.card,
            boxShadow: '0 12px 36px rgba(9,16,18,0.22)', transformOrigin: 'bottom left',
            opacity: open ? 1 : 0, transform: [{ translateY: open ? 0 : 12 }, { scale: open ? 1 : 0.7 }],
            transitionProperty: ['opacity', 'transform'], transitionDuration: still ? 0 : open ? [140, 280] : 140,
            transitionTimingFunction: open ? ['ease-out', SPRING] : 'ease-in',
          }}
        >
          {children}
        </Animated.View>
      </View>
    </>
  );
}

/** `at` is its place in the row: each one pops in a moment after the one before. */
function Source({ at, open, icon, title, onPress, disabled }: {
  at: number; open: boolean; icon: IconName; title: string; onPress: () => void; disabled?: boolean;
}) {
  const c = useColors();
  const still = useReducedMotion();
  return (
    <Pressable
      accessibilityRole="button" accessibilityLabel={title} disabled={disabled || !open} onPress={onPress}
      style={(state) => ({
        flex: 1, alignItems: 'center', gap: 8, paddingTop: 12, paddingBottom: 10, borderRadius: 22,
        backgroundColor: state.pressed || isHovered(state) ? c.sunk : undefined, opacity: disabled ? 0.4 : 1,
      })}
    >
      <Animated.View
        style={{
          width: 56, height: 56, borderRadius: 28, alignItems: 'center', justifyContent: 'center', backgroundColor: c.selected,
          transform: [{ scale: open ? 1 : 0.4 }], transitionProperty: 'transform', transitionTimingFunction: SPRING,
          transitionDuration: still ? 0 : open ? 320 : 140, transitionDelay: open && !still ? 50 + at * 45 : 0,
        }}
      >
        <Icon name={icon} size={26} color={c.accent} />
      </Animated.View>
      <Text size={15} weight={500}>{title}</Text>
    </Pressable>
  );
}
