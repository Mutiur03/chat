// Encrypts and decrypts the sound and picture of a call, frame by frame, in the browser.
// The format is that of WebRTC's own FrameCryptor, which the phone app uses:
//   a few open bytes (the media server needs them) | encrypted frame and tag | nonce | nonce length | key number
// A frame that cannot be checked is dropped, so nobody in between can add sound or picture.
const OPEN_BYTES = { key: 10, delta: 3 }; // of a VP8 frame; sound has one
const keys = new Map();

async function setKey(id, text) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(text), 'PBKDF2', false, ['deriveKey']);
  const how = { name: 'PBKDF2', salt: new TextEncoder().encode('chat-call-frames'), hash: 'SHA-256', iterations: 100000 };
  keys.set(id, await crypto.subtle.deriveKey(how, base, { name: 'AES-GCM', length: 128 }, false, ['encrypt', 'decrypt']));
}

function transform(id, sending) {
  const nonce = new Uint8Array(12);
  crypto.getRandomValues(nonce.subarray(0, 8)); // the rest counts frames
  let count = 0;
  let said = '';
  const say = (state) => {
    if (state !== said) postMessage({ id, state: (said = state) });
  };
  return new TransformStream({
    async transform(frame, out) {
      const key = keys.get(id);
      const data = new Uint8Array(frame.data);
      const open = Math.min(OPEN_BYTES[frame.type] ?? 1, data.length);
      if (!key) return;
      try {
        if (sending) {
          if (data.length === 0) return;
          new DataView(nonce.buffer).setUint32(8, count++);
          const iv = nonce.slice();
          const body = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: data.subarray(0, open) }, key, data.subarray(open)));
          const sealed = new Uint8Array(open + body.length + 14);
          sealed.set(data.subarray(0, open));
          sealed.set(body, open);
          sealed.set(iv, open + body.length);
          sealed.set([12, 0], open + body.length + 12);
          frame.data = sealed.buffer;
        } else {
          const end = data.length - 2 - data[data.length - 2];
          if (data[data.length - 2] !== 12 || end < open + 16) return say('refused');
          const iv = data.subarray(end, end + 12);
          const body = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: data.subarray(0, open) }, key, data.subarray(open, end)));
          const plain = new Uint8Array(open + body.length);
          plain.set(data.subarray(0, open));
          plain.set(body, open);
          frame.data = plain.buffer;
        }
      } catch {
        return say('refused');
      }
      say('ok');
      out.enqueue(frame);
    },
  });
}

const connect = ({ id, sending }, readable, writable) => readable.pipeThrough(transform(id, sending)).pipeTo(writable).catch(() => {});
onmessage = ({ data }) => {
  if (data.key) setKey(data.id, data.key);
  if (data.readable) connect(data, data.readable, data.writable);
};
self.onrtctransform = ({ transformer }) => connect(transformer.options, transformer.readable, transformer.writable);
