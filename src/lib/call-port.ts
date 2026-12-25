// The phone side: modules/call-crypto puts WebRTC's own frame encryption on each sender and receiver.
import { requireOptionalNativeModule } from 'expo';

type Pipe = { id: string; _peerConnectionId: number };
const native = requireOptionalNativeModule<{
  guard: (id: string, connection: number, pipe: string, sending: boolean) => void;
  setKey: (id: string, key: string) => void;
  release: () => void;
}>('CallCrypto');

/** False in an app that was built before calls were encrypted, and on iOS, where this is not built yet. */
export const canEncryptCalls = !!native;
export const connectionOptions = {};
const guarded = new Set<string>();

export function guard(pipe: Pipe, sending: boolean) {
  // A receiver and a sender may have the same id, and so may those of two connections.
  const id = `${pipe._peerConnectionId}:${sending ? 'out' : 'in'}:${pipe.id}`;
  if (!guarded.has(id)) native!.guard(id, pipe._peerConnectionId, pipe.id, sending);
  guarded.add(id);
  return id;
}
/**
 * Sends the picture as VP8, like browsers do. A phone prefers H264, whose encrypted frames browsers cannot
 * read: public/call-worker.js only knows VP8, and Chrome looks inside H264 frames before they are decrypted.
 */
export const chooseCodec = (transceiver: RTCRtpTransceiver) =>
  transceiver.setCodecPreferences(
    RTCRtpSender.getCapabilities('video')!.codecs.filter((c) => /^video\/(VP8|rtx|red|ulpfec)$/i.test(c.mimeType)),
  );
export const setKey = (id: string, key: string) => native!.setKey(id, key);
export function release() {
  guarded.clear();
  native?.release();
}
