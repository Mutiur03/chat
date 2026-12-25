// Puts the encryption of public/call-worker.js between the camera or microphone and the network.
type Pipe = RTCRtpSender | RTCRtpReceiver;
type Streams = { createEncodedStreams?: () => { readable: ReadableStream; writable: WritableStream } };

const scripted = typeof RTCRtpScriptTransform !== 'undefined';
export const canEncryptCalls = scripted || (typeof RTCRtpSender !== 'undefined' && 'createEncodedStreams' in RTCRtpSender.prototype);
/** Chrome only lets go of the frames when asked for it up front. */
export const connectionOptions = scripted ? { encodedInsertableStreams: undefined } : { encodedInsertableStreams: true };

let worker: Worker | null = null;
let ids = new WeakMap<Pipe, string>();
let count = 0;

/** From here on, nothing passes this sender or receiver unless it has a key. */
export function guard(pipe: Pipe, sending: boolean) {
  const known = ids.get(pipe);
  if (known) return known;
  const id = String(++count);
  worker ??= new Worker('/call-worker.js');
  if (scripted) pipe.transform = new RTCRtpScriptTransform(worker, { id, sending });
  else {
    const { readable, writable } = (pipe as Streams).createEncodedStreams!();
    worker.postMessage({ id, sending, readable, writable }, [readable, writable] as unknown as Transferable[]);
  }
  ids.set(pipe, id);
  return id;
}
/** The call service picks VP8 in a browser. */
export const chooseCodec = (_: RTCRtpTransceiver) => {};
export const setKey = (id: string, key: string) => worker?.postMessage({ id, key });
export function release() {
  worker?.terminate();
  worker = null;
  ids = new WeakMap();
}
