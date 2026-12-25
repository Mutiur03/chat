import { RealtimeKitProvider, useRealtimeKitSelector } from '@cloudflare/realtimekit-react-native';
import { MediaStream, RTCView } from '@cloudflare/react-native-webrtc';
import { useMemo } from 'react';
import { StyleSheet } from 'react-native';
import { CallTiles, useFit, type CallMode } from '@/components/call-tiles';
import { useCalls } from '@/lib/calls-context';
import { useMembers, type ChatId } from '@/lib/chat';

function Video({ track, mirror, onTop, whole }: { track: unknown; mirror?: boolean; onTop?: boolean; whole?: boolean }) {
  const [fit, setPicture] = useFit(whole);
  const url = useMemo(() => {
    const stream = new MediaStream(undefined);
    stream.addTrack(track as Parameters<MediaStream['addTrack']>[0]);
    return stream.toURL();
  }, [track]);
  return (
    <RTCView
      streamURL={url} objectFit={fit} mirror={mirror} zOrder={onTop ? 1 : 0} style={StyleSheet.absoluteFill}
      onDimensionsChange={whole ? (e) => setPicture(e.nativeEvent) : undefined}
    />
  );
}

function Tiles({ chat, onMode }: { chat: ChatId; onMode: (mode: CallMode) => void }) {
  // Not the names the call service gives: the keys belong to these.
  const names = new Map(useMembers(chat).map((m) => [m.user_id, m.name]));
  const joined = useRealtimeKitSelector((m) => m.participants.joined);
  const videoOn = useRealtimeKitSelector((m) => m.self.videoEnabled);
  const audioOn = useRealtimeKitSelector((m) => m.self.audioEnabled);
  const myTrack = useRealtimeKitSelector((m) => m.self.videoTrack);
  const facing = useRealtimeKitSelector((m) => (m.self.getCurrentDevices().video as unknown as { facing?: string } | undefined)?.facing);
  return (
    <CallTiles
      onMode={onMode}
      muted={!audioOn}
      mine={videoOn && myTrack ? <Video track={myTrack} mirror={facing !== 'environment'} onTop /> : null}
      people={joined.toArray().map((p) => ({
        id: p.id, name: names.get(p.customParticipantId ?? '') ?? 'Unknown', muted: !p.audioEnabled, video: p.videoEnabled && p.videoTrack ? <Video track={p.videoTrack} whole={joined.size === 1} /> : null,
      }))}
    />
  );
}

export function CallMedia({ onMode }: { onMode: (mode: CallMode) => void }) {
  const { meeting, current } = useCalls();
  return meeting && current ? <RealtimeKitProvider value={meeting}><Tiles chat={current.conversationId} onMode={onMode} /></RealtimeKitProvider> : null;
}
