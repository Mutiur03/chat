import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { Image } from 'expo-image';
import { memo, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Platform, Pressable, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Icon } from '@/components/icon';
import { Ruler } from '@/components/ticks';
import { IconButton, Text } from '@/components/ui';
import { errorText } from '@/lib/backend';
import { callTitle, type Call } from '@/lib/calls-context';
import type { ChatId, Message } from '@/lib/chat';
import { notice } from '@/lib/dialogs';
import { clock, duration, fileSize } from '@/lib/format';
import { openFile } from '@/lib/media';
import { fetchFile, useFile, type FileRef } from '@/lib/files';
import { readMessage, useKeys, type Readable } from '@/lib/keys';
import type { Pending } from '@/lib/outbox';
import { useColors, useWide } from '@/lib/theme';

export type Item = { type: 'sent'; message: Message } | { type: 'pending'; message: Pending };
type Status = 'pending' | 'failed' | 'sent' | 'delivered' | 'seen' | null;

const STATUS: Record<NonNullable<Status>, string> = { pending: 'Sending', failed: 'Not sent', sent: 'Sent', delivered: 'Delivered', seen: 'Seen' };

/** One tick: sent. Two: delivered. Two in colour: seen. */
export function StatusTicks({ status }: { status: 'pending' | 'sent' | 'delivered' | 'seen' }) {
  const c = useColors();
  const name = status === 'pending' ? 'clock' : status === 'sent' ? 'check' : 'checks';
  return (
    <View accessible accessibilityLabel={STATUS[status]}>
      <Icon name={name} size={status === 'pending' ? 14 : 18} width={2} color={status === 'seen' ? c.seen : c.muted} />
    </View>
  );
}

/** What a line of the chat says, whether it was sent or still waits here. */
export const contentOf = (conversation_id: ChatId, item: Item): Readable => {
  if (item.type === 'sent') return readMessage(conversation_id, item.message);
  const { kind, body, file } = item.message;
  return { state: 'ok', kind, body: body ?? undefined, name: file?.name, mime: file?.mime, ms: file?.durationMs };
};

/** On a computer, people right-click a message instead of holding it. */
const rightClick = (open: () => void) =>
  Platform.OS === 'web' ? { onContextMenu: (e: { preventDefault: () => void }) => { e.preventDefault(); open(); } } : null;

/** `last` closes a run of messages from one person: it gets the pointed corner, the time and the status. */
export const MessageBubble = memo(function MessageBubble({ conversationId, item, mine, sender, status, last, onLongPress, onInfo }: {
  conversationId: ChatId; item: Item; mine: boolean; sender: string | null; status: Status; last: boolean; onLongPress: (item: Item) => void; onInfo?: (id: string) => void;
}) {
  const c = useColors();
  const wide = useWide();
  useKeys();
  const m = item.message;
  const read = contentOf(conversationId, item);
  const deleted = item.type === 'sent' && !!item.message.deleted_at;
  const localUri = item.type === 'pending' ? item.message.file?.uri : undefined;
  const key = item.type === 'sent' ? item.message.media_key : null;
  const { name, mime, file: secret } = read;
  const file = useMemo<FileRef | null>(() => (key ? { key, name, mime, secret } : null), [key, name, mime, secret]);
  const failed = item.type === 'pending' ? item.message.error : undefined;
  const hidden = !deleted && read.state !== 'ok';
  const photo = read.kind === 'image' && !deleted;
  const ticks = status && status !== 'failed' && !deleted ? status : null;

  return (
    <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', paddingHorizontal: 16, paddingVertical: 2 }}>
      {sender ? <Text size={13} color={c.muted} style={styles.meta}>{sender}</Text> : null}
      <Pressable
        onLongPress={() => onLongPress(item)}
        {...rightClick(() => onLongPress(item))}
        onPress={failed ? () => onLongPress(item) : undefined}
        accessibilityHint="Hold for options"
        style={[
          styles.bubble, wide && { maxWidth: 520 }, { backgroundColor: mine ? c.mine : c.card }, photo && { paddingHorizontal: 0, paddingVertical: 0 },
          last && (mine ? { borderBottomRightRadius: 6 } : { borderBottomLeftRadius: 6 }),
        ]}
      >
        {deleted ? (
          <Text color={mine ? c.onMineMuted : c.muted}>Message deleted</Text>
        ) : hidden ? (
          <Text color={mine ? c.onMineMuted : c.muted}>{read.state === 'locked' ? 'This device does not have the key for this message.' : 'This message failed a security check, so it is not shown.'}</Text>
        ) : photo ? (
          <ImageBody file={file} localUri={localUri} />
        ) : read.kind === 'voice' ? (
          <VoiceBody mine={mine} file={file} localUri={localUri} ms={read.ms ?? 0} />
        ) : read.kind === 'file' ? (
          <FileBody
            mine={mine}
            file={file}
            name={name || 'File'}
            localUri={localUri}
            mime={mime ?? null}
            size={read.size ?? null}
          />
        ) : (
          <Text selectable={false} color={mine ? c.onMine : c.text}>{read.body}</Text>
        )}
      </Pressable>
      {failed ? <Text size={13} color={c.danger} style={styles.meta}>Not sent. {failed} Tap for options.</Text>
        : last ? (
          <Pressable
            accessibilityRole={ticks && onInfo ? 'button' : undefined} accessibilityLabel={`${ticks ? `${STATUS[ticks]}, ` : ''}${clock(m.created_at)}${read.warning && !deleted ? `, ${read.warning}` : ''}`}
            disabled={!ticks || ticks === 'pending' || !onInfo} hitSlop={8} onPress={() => onInfo?.(m.id)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 6, paddingVertical: 2 }}
          >
            <Text size={13} color={c.muted} style={{ fontVariant: ['tabular-nums'] }}>{clock(m.created_at)}{read.warning && !deleted ? ` · ${read.warning}` : ''}</Text>
            {ticks ? <StatusTicks status={ticks} /> : null}
          </Pressable>
        ) : null}
    </View>
  );
});

/** A finished call, between the messages. Tapping it offers to call again. */
export function CallBubble({ call, mine, sender, onPress }: { call: Call; mine: boolean; sender: string | null; onPress?: () => void }) {
  const c = useColors();
  const missed = !mine && call.status === 'missed';
  const title = callTitle(call, mine);
  const detail = call.status === 'declined' ? 'Declined'
    : call.status === 'missed' ? (mine ? 'No answer' : onPress ? 'Tap to call back' : 'Not answered')
    : duration((call.ended_at ?? 0) - (call.answered_at ?? call.ended_at ?? 0));
  return (
    <View style={{ alignItems: mine ? 'flex-end' : 'flex-start', paddingHorizontal: 16, paddingVertical: 2 }}>
      {sender ? <Text size={13} color={c.muted} style={styles.meta}>{sender}</Text> : null}
      <Pressable
        accessibilityRole="button" accessibilityLabel={`${title}, ${detail}, ${clock(call.created_at)}`} disabled={!onPress} onPress={onPress}
        style={({ pressed }) => [
          styles.bubble, mine ? { borderBottomRightRadius: 6 } : { borderBottomLeftRadius: 6 },
          { backgroundColor: mine ? c.mine : c.card, flexDirection: 'row', alignItems: 'center', gap: 12, paddingLeft: 10, paddingRight: 20, opacity: pressed ? 0.8 : 1 },
        ]}
      >
        <View style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: mine ? 'rgba(255,255,255,0.13)' : c.sunk }}>
          <Icon name={call.video ? 'video' : 'phone'} size={22} color={missed ? c.danger : mine ? c.onMine : c.accent} />
        </View>
        <View style={{ flexShrink: 1 }}>
          <Text size={16} weight={500} color={mine ? c.onMine : c.text}>{title}</Text>
          <Text size={14} color={mine ? c.onMineMuted : c.muted} style={{ fontVariant: ['tabular-nums'] }}>{detail}</Text>
        </View>
      </Pressable>
      <Text size={13} color={c.muted} style={styles.meta}>{clock(call.created_at)}</Text>
    </View>
  );
}

function ImageBody({ file, localUri }: { file: FileRef | null; localUri?: string }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = useState(false);
  const copy = useFile(localUri ? null : file);
  const uri = localUri ?? copy;
  const source = uri ? { uri } : null;
  return (
    <>
      <Pressable accessibilityRole="imagebutton" accessibilityLabel="Photo" disabled={!source} onPress={() => setOpen(true)}>
        <View style={{ width: 270, height: 220, backgroundColor: c.sunk, justifyContent: 'center' }}>
          {source ? <Image source={source} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} /> : <ActivityIndicator color={c.accent} />}
        </View>
      </Pressable>
      <Modal visible={open} onRequestClose={() => setOpen(false)} animationType="fade" statusBarTranslucent>
        <View style={{ flex: 1, backgroundColor: '#05090A' }}>
          {source ? <Image source={source} style={{ flex: 1 }} contentFit="contain" /> : null}
          <View style={{ position: 'absolute', top: insets.top + 8, right: 12 }}>
            <IconButton icon="close" label="Close photo" color="#fff" onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}

function VoiceBody({ mine, file, localUri, ms }: { mine: boolean; file: FileRef | null; localUri?: string; ms: number }) {
  const c = useColors();
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const [loaded, setLoaded] = useState(false);
  const total = ms || status.duration * 1000 || 0;
  const progress = total ? Math.min(1, (status.currentTime * 1000) / total) : 0;

  useEffect(() => {
    if (!status.didJustFinish) return;
    player.pause();
    player.seekTo(0);
  }, [status.didJustFinish, player]);

  async function toggle() {
    try {
      if (status.playing) return player.pause();
      if (!loaded) {
        player.replace({ uri: localUri ?? (await fetchFile({ ...file!, name: Platform.OS === 'web' ? 'voice.webm' : 'voice.m4a' })) });
        setLoaded(true);
      }
      player.play();
    } catch (e) {
      notice('Could not play', errorText(e));
    }
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: -4, marginLeft: -10 }}>
      <IconButton
        icon={status.playing ? 'pause' : 'play'} label={status.playing ? 'Pause voice message' : 'Play voice message'}
        color={mine ? c.onMine : c.text} onPress={toggle}
      />
      <Ruler lit={Math.round(progress * 31)} on={mine ? c.onMine : c.accent} off={mine ? '#7FAAB1' : c.tick} />
      <Text size={14} color={mine ? c.onMineMuted : c.muted} style={{ minWidth: 32, textAlign: 'right', fontVariant: ['tabular-nums'] }}>
        {duration(status.playing ? status.currentTime * 1000 : total)}
      </Text>
    </View>
  );
}

function FileBody({ mine, file, localUri, name, mime, size }: { mine: boolean; file: FileRef | null; localUri?: string; name: string; mime: string | null; size: number | null }) {
  const c = useColors();
  const [busy, setBusy] = useState(false);
  const tint = mine ? c.onMine : c.accent;
  const dot = name.lastIndexOf('.');
  const ending = dot > 0 && name.length - dot <= 6 ? name.slice(dot + 1).toUpperCase() : '';
  const isPicture = !!mime?.startsWith('image/');
  const copy = useFile(isPicture && !localUri ? file : null);
  const picture = isPicture ? (localUri ?? copy) : null;
  const detail = [ending || 'File', fileSize(size)].filter(Boolean).join(' · ');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Open ${name}`}
      disabled={!file || busy}
      onPress={async () => {
        setBusy(true);
        try {
          await openFile({ ...file!, name });
        } catch (e) {
          notice('Could not open file', errorText(e));
        } finally {
          setBusy(false);
        }
      }}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 12, marginLeft: -6, minWidth: 200 }}
    >
      <View style={{ width: 48, height: 48, borderRadius: 14, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: mine ? 'rgba(255,255,255,0.13)' : c.sunk }}>
        {picture ? <Image source={{ uri: picture }} style={StyleSheet.absoluteFill} contentFit="cover" transition={120} /> : null}
        {busy ? <ActivityIndicator color={tint} /> : picture ? null : <Icon name="file" size={24} color={tint} />}
      </View>
      <View style={{ flexShrink: 1 }}>
        <Text numberOfLines={1} ellipsizeMode="middle" size={16} weight={500} color={mine ? c.onMine : c.text}>{name}</Text>
        <Text size={14} color={mine ? c.onMineMuted : c.muted}>{detail}</Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  bubble: { maxWidth: '82%', borderRadius: 22, paddingHorizontal: 16, paddingVertical: 10, overflow: 'hidden' },
  meta: { paddingHorizontal: 6, paddingVertical: 2, fontVariant: ['tabular-nums'] },
});
