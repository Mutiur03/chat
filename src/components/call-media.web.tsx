import type RealtimeKitClient from '@cloudflare/realtimekit';
import { useEffect, useReducer, useRef } from 'react';
import { CallTiles, type CallMode } from '@/components/call-tiles';
import { useCalls } from '@/lib/calls-context';

function Media({ track, kind, mirror }: { track: MediaStreamTrack; kind: 'audio' | 'video'; mirror?: boolean }) {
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
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover', transform: mirror ? 'scaleX(-1)' : undefined }}
    />
  );
}

function Tiles({ meeting, onMode }: { meeting: RealtimeKitClient; onMode: (mode: CallMode) => void }) {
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
          id: p.id, name: p.name, muted: !p.audioEnabled, video: p.videoEnabled && p.videoTrack ? <Media kind="video" track={p.videoTrack} /> : null,
        }))}
      />
    </>
  );
}

export function CallMedia({ onMode }: { onMode: (mode: CallMode) => void }) {
  const { meeting } = useCalls();
  return meeting ? <Tiles meeting={meeting} onMode={onMode} /> : null;
}
