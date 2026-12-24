import { RecordingPresets, requestRecordingPermissionsAsync, setAudioModeAsync, useAudioRecorder } from 'expo-audio';
import { randomUUID } from 'expo-crypto';
import { useEffect, useRef, useState } from 'react';
import { Platform, TextInput, View } from 'react-native';
import { Ruler } from '@/components/ticks';
import { IconButton, noOutline, Text } from '@/components/ui';
import { errorText } from '@/lib/backend';
import { useCalls } from '@/lib/calls-context';
import type { ChatId } from '@/lib/chat';
import { choose, notice } from '@/lib/dialogs';
import { duration } from '@/lib/format';
import { pickDocument, pickImage, type LocalFile } from '@/lib/media';
import { enqueue, type Kind } from '@/lib/outbox';
import { font, useColors } from '@/lib/theme';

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

  const attach = (pick: () => Promise<LocalFile | null>, kind: Kind) => async () => {
    try {
      const file = await pick();
      if (file) send(kind, null, file);
    } catch (e) {
      notice('Could not attach', errorText(e));
    }
  };

  async function record() {
    if (recording.current) return;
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
    <View style={bar}>
      <IconButton
        icon="add" label="Attach"
        onPress={() => choose('Attach', [
          { text: 'Photo', icon: 'image', onPress: attach(() => pickImage('library'), 'image') },
          { text: 'File', icon: 'file', onPress: attach(pickDocument, 'file') },
        ])}
      />
      <View style={[pill, { alignItems: 'flex-end', paddingRight: 4 }]}>
        <TextInput
          accessibilityLabel="Message" placeholder="Message" placeholderTextColor={c.muted} multiline rows={1} maxLength={4000} value={text}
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
          <IconButton icon="camera" label="Take photo" size={22} color={c.muted} onPress={attach(() => pickImage('camera'), 'image')} disabled={!!call} />
        )}
      </View>
      {text.trim() ? (
        <IconButton icon="send" label="Send" color={c.onAccent} back={c.accent} onPress={sendText} />
      ) : (
        <IconButton icon="mic" label="Record voice message" onPress={record} disabled={!!call} />
      )}
    </View>
  );
}
