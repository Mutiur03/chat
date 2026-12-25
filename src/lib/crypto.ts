// The end-to-end encryption itself: no storage, no network, no screens. Built only from the audited
// @noble libraries. docs/encryption.md explains the design; tests/crypto.test.mjs checks it.
//
// Account key: made on the first device, never sent anywhere. Other devices get it by typing it in.
// Chat key:    one random key per chat and "epoch", locked for each member separately. A new epoch
//              starts whenever someone joins, leaves or gets a new account key.
// Message:     signed by its sender, then encrypted with the chat key.
import { xchacha20poly1305 } from '@noble/ciphers/chacha.js';
import { bytesToUtf8 } from '@noble/ciphers/utils.js';
import { ed25519, x25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, concatBytes, utf8ToBytes } from '@noble/hashes/utils.js';

export const randomBytes = (length: number) => globalThis.crypto.getRandomValues(new Uint8Array(length));

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
/** Not btoa: that goes through a string of single characters, and phones do not have it everywhere. */
export function toBase64(bytes: Uint8Array) {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += ALPHABET[n >> 18] + ALPHABET[(n >> 12) & 63]
      + (i + 1 < bytes.length ? ALPHABET[(n >> 6) & 63] : '=') + (i + 2 < bytes.length ? ALPHABET[n & 63] : '=');
  }
  return out;
}
export function fromBase64(text: string) {
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(text) || text.length % 4) throw new Error('Not base64');
  const clean = text.replace(/=+$/, '');
  const out = new Uint8Array(Math.floor((clean.length * 3) / 4));
  let bits = 0;
  let value = 0;
  let at = 0;
  for (const letter of clean) {
    value = ((value << 6) | ALPHABET.indexOf(letter)) & 0xffffff;
    bits += 6;
    if (bits >= 8) out[at++] = (value >> (bits -= 8)) & 255;
  }
  return out;
}

/** Joins texts so that no two different lists give the same result. */
const label = (...parts: (string | number)[]) => utf8ToBytes(JSON.stringify(parts));
const derive = (key: Uint8Array, ...purpose: (string | number)[]) => hkdf(sha256, key, undefined, label('chat-e2ee-1', ...purpose), 32);

function lock(key: Uint8Array, plain: Uint8Array, about: Uint8Array) {
  const nonce = randomBytes(24);
  return concatBytes(nonce, xchacha20poly1305(key, nonce, about).encrypt(plain));
}
const unlock = (key: Uint8Array, box: Uint8Array, about: Uint8Array) =>
  xchacha20poly1305(key, box.subarray(0, 24), about).decrypt(box.subarray(24));

// ---- Account key

const SECRET_BYTES = 20;
// Without I, L, O and U, which are easy to misread.
const CODE = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

export type Account = { lockSecret: Uint8Array; signSecret: Uint8Array; publicKey: string };

export const newSecret = () => randomBytes(SECRET_BYTES);

/** Everything follows from the secret, so the recovery code is all another device needs. */
export function openAccount(secret: Uint8Array): Account {
  const lockSecret = derive(secret, 'lock');
  const signSecret = derive(secret, 'sign');
  return { lockSecret, signSecret, publicKey: toBase64(concatBytes(x25519.getPublicKey(lockSecret), ed25519.getPublicKey(signSecret))) };
}
/** The two halves of a public key: to lock something for its owner, and to check their signature. */
function splitPublic(publicKey: string) {
  const bytes = fromBase64(publicKey);
  if (bytes.length !== 64) throw new Error('Bad public key');
  return { lockFor: bytes.subarray(0, 32), checkWith: bytes.subarray(32) };
}

/** Whether things can be locked for its owner. A made-up key would stop everyone else in the chat from writing. */
export function isPublicKey(text: string) {
  try {
    const { lockFor, checkWith } = splitPublic(text);
    x25519.getSharedSecret(new Uint8Array(32).fill(1), lockFor); // throws for points that give the same secret to everyone
    return toBase64(fromBase64(text)) === text && !ed25519.Point.fromBytes(checkWith).isSmallOrder();
  } catch {
    return false;
  }
}

export function secretToCode(secret: Uint8Array) {
  const bits = Array.from(secret, (b) => b.toString(2).padStart(8, '0')).join('');
  return bits.match(/.{5}/g)!.map((x) => CODE[parseInt(x, 2)]).join('').match(/.{4}/g)!.join(' ');
}
/** Null when it cannot be a recovery code. Forgives spaces, dashes, small letters and lookalikes. */
export function codeToSecret(code: string) {
  const clean = code.toUpperCase().replace(/[\s-]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (clean.length !== (SECRET_BYTES * 8) / 5 || [...clean].some((x) => !CODE.includes(x))) return null;
  const bits = [...clean].map((x) => CODE.indexOf(x).toString(2).padStart(5, '0')).join('');
  return Uint8Array.from(bits.match(/.{8}/g)!, (x) => parseInt(x, 2));
}

/** Sixty digits that two people compare. The same on both phones unless someone sits in between. */
export function safetyNumber(a: { user_id: string; public_key: string }, b: { user_id: string; public_key: string }) {
  const half = (x: typeof a) => {
    const hash = derive(fromBase64(x.public_key), 'safety', x.user_id);
    return Array.from({ length: 6 }, (_, i) => {
      const n = hash.subarray(i * 5, i * 5 + 5).reduce((sum, byte) => sum * 256 + byte, 0);
      return String(n % 100_000).padStart(5, '0');
    });
  };
  return [half(a), half(b)].sort((x, y) => (x.join() < y.join() ? -1 : 1)).flat();
}

// ---- Who belongs in a chat

/** What this device remembers by itself, so that the server cannot add a reader unnoticed. */
export type Seats = {
  /** The other person of a chat for two. Empty when their account is gone. */
  dm?: string;
  known?: string[];
  /** Those who came later, until the user has seen it. */
  joined?: string[];
};
/** Checks the people a chat key is for. Throws when someone extra is in a chat for two. */
export function admit(seats: Seats, me: string, roster: Person[]): Seats {
  const ids = roster.map((p) => p.user_id);
  if (seats.dm !== undefined) {
    if (ids.length > 2 || (seats.dm && ids.some((x) => x !== me && x !== seats.dm))) throw new Error('Someone who does not belong in this chat was added to it.');
    return seats;
  }
  const { known, joined = [] } = seats;
  const came = known ? ids.filter((x) => x !== me && !known.includes(x)) : [];
  return { known: ids, joined: [...new Set([...joined, ...came])].filter((x) => ids.includes(x)) };
}

// ---- Chat key

export type Person = { user_id: string; public_key: string };
/** What the server keeps about one epoch. It can read all of this except the key inside `share`. */
export type Epoch = { conversation_id: string; epoch: number; creator_id: string; roster: Person[]; commit: string; signature: string };
export type ChatKey = Pick<Epoch, 'conversation_id' | 'epoch' | 'roster'> & { key: Uint8Array };

const byId = (a: Person, b: Person) => (a.user_id < b.user_id ? -1 : 1);
const commitTo = (key: Uint8Array, conversation_id: string, epoch: number) => toBase64(derive(key, 'commit', conversation_id, epoch));
const epochText = (e: Omit<Epoch, 'signature'>) =>
  label('epoch', e.conversation_id, e.epoch, e.creator_id, e.commit, JSON.stringify([...e.roster].sort(byId).map((p) => [p.user_id, p.public_key])));

function lockForPerson(key: Uint8Array, conversation_id: string, epoch: number, person: Person) {
  const { lockFor } = splitPublic(person.public_key);
  const once = randomBytes(32);
  const oncePublic = x25519.getPublicKey(once);
  const box = derive(concatBytes(x25519.getSharedSecret(once, lockFor), oncePublic, lockFor), 'share');
  return toBase64(concatBytes(oncePublic, lock(box, key, label('share', conversation_id, epoch, person.user_id))));
}

/** Starts a new epoch: a fresh key, locked for everyone in the roster, signed by its creator. */
export function createEpoch(account: Account, creator_id: string, conversation_id: string, epoch: number, people: Person[]) {
  const key = randomBytes(32);
  const roster = people.map(({ user_id, public_key }) => ({ user_id, public_key })).sort(byId);
  if (roster.find((p) => p.user_id === creator_id)?.public_key !== account.publicKey) throw new Error('The creator must be in the roster');
  const unsigned = { conversation_id, epoch, creator_id, roster, commit: commitTo(key, conversation_id, epoch) };
  return {
    epoch: { ...unsigned, signature: toBase64(ed25519.sign(epochText(unsigned), account.signSecret)) } satisfies Epoch,
    shares: roster.map((p) => ({ user_id: p.user_id, share: lockForPerson(key, conversation_id, epoch, p) })),
    chatKey: { conversation_id, epoch, roster, key } satisfies ChatKey,
  };
}

/** Throws unless a member of the roster made exactly this key for exactly this chat, epoch and roster. */
export function openEpoch(account: Account, me: string, e: Epoch, share: string): ChatKey {
  const creator = e.roster.find((p) => p.user_id === e.creator_id);
  if (!creator || new Set(e.roster.map((p) => p.user_id)).size !== e.roster.length) throw new Error('Bad roster');
  if (e.roster.find((p) => p.user_id === me)?.public_key !== account.publicKey) throw new Error('Locked for another key');
  if (!ed25519.verify(fromBase64(e.signature), epochText(e), splitPublic(creator.public_key).checkWith)) throw new Error('Bad signature');
  const bytes = fromBase64(share);
  const oncePublic = bytes.subarray(0, 32);
  const { lockFor } = splitPublic(account.publicKey);
  const box = derive(concatBytes(x25519.getSharedSecret(account.lockSecret, oncePublic), oncePublic, lockFor), 'share');
  const key = unlock(box, bytes.subarray(32), label('share', e.conversation_id, e.epoch, me));
  if (commitTo(key, e.conversation_id, e.epoch) !== e.commit) throw new Error('Not the key that was signed');
  return { conversation_id: e.conversation_id, epoch: e.epoch, roster: e.roster, key };
}

// ---- Messages

export type Content = {
  kind: 'text' | 'image' | 'file' | 'voice';
  body?: string;
  name?: string;
  mime?: string;
  size?: number;
  ms?: number;
  /** The key of the attached file. */
  file?: string;
};

const messageText = (k: ChatKey, id: string, sender: string) => label('message', k.conversation_id, k.epoch, id, sender);
const messageKey = (k: ChatKey) => derive(k.key, 'messages');

export function sealMessage(account: Account, me: string, k: ChatKey, id: string, content: Content) {
  const json = utf8ToBytes(JSON.stringify(content));
  // Rounded up with spaces, so that the length says little about the text.
  const plain = new Uint8Array(Math.ceil(json.length / 64) * 64).fill(32);
  plain.set(json);
  const about = messageText(k, id, me);
  const signature = ed25519.sign(concatBytes(about, plain), account.signSecret);
  return toBase64(lock(messageKey(k), concatBytes(signature, plain), about));
}

/** Throws unless `sender` wrote exactly this, as message `id` of this chat. */
export function openMessage(k: ChatKey, id: string, sender: string, sealed: string): Content {
  const author = k.roster.find((p) => p.user_id === sender);
  if (!author) throw new Error('The sender is not in this chat');
  const about = messageText(k, id, sender);
  const opened = unlock(messageKey(k), fromBase64(sealed), about);
  const plain = opened.subarray(64);
  if (!ed25519.verify(opened.subarray(0, 64), concatBytes(about, plain), splitPublic(author.public_key).checkWith)) throw new Error('Bad signature');
  return JSON.parse(bytesToUtf8(plain)) as Content;
}

// ---- Files: AES-GCM pieces. The key is used for one file only, so a counter is a safe nonce.
// The last piece is marked, so a file cannot be cut short, and pieces cannot change places.

export const PIECE = 1024 * 1024;
export const TAG = 16;
export function pieceNonce(index: number, last: boolean) {
  const nonce = new Uint8Array(12);
  new DataView(nonce.buffer).setUint32(7, index);
  nonce[11] = last ? 1 : 0;
  return nonce;
}
export const pieces = (size: number) => Math.max(1, Math.ceil(size / PIECE));
export const sealedSize = (size: number) => size + pieces(size) * TAG;

// ---- Calls

/** Everyone in a call sends with their own key, so the call service cannot swap people or echo them back. */
export const callKey = (k: ChatKey, call_id: string, sender: string) => bytesToHex(derive(k.key, 'call', k.conversation_id, call_id, sender));
