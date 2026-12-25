// End-to-end encryption of calls. The call service passes sound and picture on, but cannot open them:
// the keys come from the chat key, which it never sees.
import type RealtimeKitClient from '@cloudflare/realtimekit';
import { callKey, type ChatKey } from './crypto';
import { canEncryptCalls, chooseCodec, connectionOptions, guard, release, setKey } from './call-port';
import { PermanentError } from './backend';

type Pipe = Parameters<typeof guard>[0];
type Call = { key: ChatKey; call_id: string; me: string };
let call: Call | null = null;
/** ponytail: whoever joins later is heard but not seen. Show the pictures in pages if calls get that big. */
const MAX_PICTURES = 12;
/** Which guarded receiver brings which track, and whose key it has now. */
const incoming = new Map<string, { id: string; user_id?: string }>();

const keyFor = (c: Call, user_id: string | undefined) =>
  user_id && c.key.roster.some((p) => p.user_id === user_id) ? callKey(c.key, c.call_id, user_id) : null;

// Every connection the call service makes goes through this, before it can send its first frame.
// Without a call there is no key, and without a key nothing passes.
let patched = false;
function patch() {
  if (patched) return;
  patched = true;
  const Original = globalThis.RTCPeerConnection;
  const out = (pipe: Pipe) => {
    const id = guard(pipe, true);
    if (call) setKey(id, keyFor(call, call.me)!);
  };
  globalThis.RTCPeerConnection = class extends Original {
    constructor(options?: RTCConfiguration, ...rest: []) {
      super({ ...options, ...connectionOptions }, ...rest);
      this.addEventListener('track', ({ receiver, track }: RTCTrackEvent) => {
        incoming.set(track.id, { id: guard(receiver as never, false) });
      });
    }
    addTransceiver(...args: Parameters<RTCPeerConnection['addTransceiver']>) {
      const t = super.addTransceiver(...args);
      if (t) {
        out(t.sender as never);
        guard(t.receiver as never, false);
        if ((typeof args[0] === 'string' ? args[0] : args[0].kind) === 'video') chooseCodec(t);
      }
      return t;
    }
    addTrack(...args: Parameters<RTCPeerConnection['addTrack']>) {
      const sender = super.addTrack(...args);
      out(sender as never);
      return sender;
    }
  };
}

/** Call before connecting. Then `follow` the meeting, and `stop` when it is over. */
export function encryptCall(key: ChatKey, call_id: string, me: string) {
  if (!canEncryptCalls) throw new PermanentError('Calls are encrypted now. Install the newest version of the app to call.');
  release();
  incoming.clear();
  patch();
  const mine: Call = { key, call_id, me };
  call = mine;
  return {
    /** Gives each incoming track the key of the person it is said to come from. If that is a lie, nothing opens. */
    follow: async (client: RealtimeKitClient) => {
      const { joined } = client.participants;
      // Left to itself, the call service sometimes never fetches the sound of someone who joins at the same moment.
      const fetch = (id: string) =>
        void client.participants.subscribe([id], joined.size > MAX_PICTURES ? ['audio'] : ['audio', 'video']).catch(() => {});
      await client.participants.setViewMode('MANUAL');
      joined.on('participantJoined', (p) => fetch(p.id));
      for (const p of joined.toArray()) fetch(p.id);
      const match = () => {
        if (call !== mine) return;
        for (const p of joined.toArray()) {
          const user_id = p.customParticipantId;
          const theirs = keyFor(mine, user_id);
          for (const track of [p.audioTrack, p.videoTrack, p.screenShareTracks?.audio, p.screenShareTracks?.video]) {
            const pipe = track && incoming.get(track.id);
            if (!theirs || !pipe || pipe.user_id === user_id) continue; // someone who is not in the chat stays silent
            pipe.user_id = user_id;
            setKey(pipe.id, theirs);
          }
        }
      };
      for (const event of ['participantJoined', 'audioUpdate', 'videoUpdate', 'screenShareUpdate'] as const) joined.on(event, match);
      match();
    },
    stop: () => {
      if (call !== mine) return;
      call = null;
      incoming.clear();
      release();
    },
  };
}
