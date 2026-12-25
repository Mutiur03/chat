import type RealtimeKitClient from '@cloudflare/realtimekit';
import { useEffect, useReducer, useRef } from 'react';
import { CallTiles, useFit, type CallMode } from '@/components/call-tiles';
import { useCalls } from '@/lib/calls-context';
import { useMembers, type ChatId } from '@/lib/chat';

function Media({ track, kind, mirror, whole }: { track: MediaStreamTrack; kind: 'audio' | 'video'; mirror?: boolean; whole?: boolean }) {
  const [fit, setPicture] = useFit(whole);
  const ref = useRef<HTMLVideoElement & HTMLAudioElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.srcObject = new MediaStream([track]);
    element.play().catch((e) => console.warn('Playback blocked', e));
    return () => {
      element.srcObject = null;
    };
  }, [track]);
  if (kind === 'audio') return <audio ref={ref} autoPlay />;
  return (
    <video
      ref={ref} autoPlay playsInline muted
      onResize={(e) => setPicture({ width: e.currentTarget.videoWidth, height: e.currentTarget.videoHeight })}
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: fit, transform: mirror ? 'scaleX(-1)' : undefined }}
    />
  );
}

function Tiles({ chat, meeting, onMode }: { chat: ChatId; meeting: RealtimeKitClient; onMode: (mode: CallMode) => void }) {
  // Not the names the call service gives: the keys belong to these.
  const names = new Map(useMembers(chat).map((m) => [m.user_id, m.name]));
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    const { self, participants } = meeting;
    self.on('*', redraw);
    participants.joined.on('*', redraw);
    return () => {
      self.off('*', redraw);
      participants.joined.off('*', redraw);
    };
  }, [meeting]);

  const people = meeting.participants.joined.toArray();
  const { self } = meeting;
  return (
    <>
      {people.map((p) => (p.audioEnabled && p.audioTrack ? <Media key={p.id} kind="audio" track={p.audioTrack} /> : null))}
      <CallTiles
        onMode={onMode}
        muted={!self.audioEnabled}
        mine={self.videoEnabled && self.videoTrack ? <Media kind="video" track={self.videoTrack} mirror /> : null}
        people={people.map((p) => ({
          id: p.id, name: names.get(p.customParticipantId ?? '') ?? 'Unknown', muted: !p.audioEnabled, video: p.videoEnabled && p.videoTrack ? <Media kind="video" track={p.videoTrack} whole={people.length === 1} /> : null,
        }))}
      />
    </>
  );
}

export function CallMedia({ onMode }: { onMode: (mode: CallMode) => void }) {
  const { meeting, current } = useCalls();
  return meeting && current ? <Tiles chat={current.conversationId} meeting={meeting} onMode={onMode} /> : null;
}
