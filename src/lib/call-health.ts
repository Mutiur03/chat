// What happens to a call while the network is bad. RealtimeKit reconnects by itself; this waits for that,
// says when the connection is weak, and gives up when it stays away.
import type RealtimeKitClient from '@cloudflare/realtimekit';

const GIVE_UP_MS = 30_000;

/** Call before joining. `isLive` tells whether this is still the call the user is in. */
export function watchConnection(
  client: RealtimeKitClient,
  { isGroup, isLive, onWeak, onLost }: { isGroup: boolean; isLive: () => boolean; onWeak: (weak: boolean) => void; onLost: () => void },
) {
  const down = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const set = (part: string, isDown: boolean) => {
    if (!isLive()) return clearTimeout(timer);
    const was = down.size > 0;
    if (isDown) down.add(part);
    else down.delete(part);
    const weak = down.size > 0;
    if (weak === was) return;
    clearTimeout(timer);
    if (weak) timer = setTimeout(() => isLive() && onLost(), GIVE_UP_MS);
    onWeak(weak);
  };

  client.meta.on('mediaConnectionUpdate', ({ transport, state }) => {
    if (state === 'connected') set(transport, false);
    else if (state === 'disconnected' || state === 'failed') set(transport, true);
  });
  client.self.on('roomLeft', ({ state }) => {
    if (state === 'disconnected') set('room', true); // it joins again when the network is back
    else if (state !== 'left' && isLive()) onLost();
  });
  client.self.on('roomJoined', () => set('room', false));
  // Hanging up ends the call on our server, which both sides hear at once. So this is someone who lost the network.
  if (isGroup) return;
  client.participants.joined.on('participantLeft', () => set('other', true));
  client.participants.joined.on('participantJoined', () => set('other', false));
}
