// This device's keys: the account key, the chat keys it could open, and the public keys of other people.
// ponytail: they are kept in the app's private storage, beside the login. Move them to the phone's
// secure storage before publishing on iOS, where that storage can end up in a backup.
import type { FunctionReturnType } from 'convex/server';
import { useSyncExternalStore } from 'react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { convex, PermanentError } from './backend';
import { readCache, writeCache } from './cache';
import { admit, codeToSecret, createEpoch, fromBase64, newSecret, openAccount, openEpoch, openMessage, secretToCode, toBase64, type Account, type ChatKey, type Content, type Person, type Seats } from './crypto';

type ChatId = Id<'conversations'>;
type Row = FunctionReturnType<typeof api.keys.mine>[number];
type Sent = FunctionReturnType<typeof api.messages.list>['page'][number];
type Saved = Omit<ChatKey, 'key'> & { key: string };
/** `changed` until the user has looked at it; `verified` is the key they compared. */
type Pin = { public_key: string; changed?: boolean; verified?: string };

let account: (Account & { uid: string }) | null = null;
let ring = new Map<string, ChatKey[]>(); // per chat, oldest first
let pins: Record<string, Pin> = {};
let seats: Record<string, Seats> = {}; // per chat
/** Per chat: the time of the oldest sealed message we opened. */
let sealedSince: Record<string, number> = {};
const refused = new Set<string>();
const opened = new Map<string, { about: string; result: Readable; author?: string }>();

let version = 0;
const listeners = new Set<() => void>();
const changed = () => {
  version++;
  listeners.forEach((l) => l());
};
/** Refreshes a component when keys arrive or change. The functions below then give new answers. */
export const useKeys = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => version,
    () => version,
  );

function load() {
  ring = new Map();
  for (const { key, ...rest } of readCache<Saved[]>('ring', [])) ring.set(rest.conversation_id, [...(ring.get(rest.conversation_id) ?? []), { ...rest, key: fromBase64(key) }]);
  pins = readCache('pins', {});
  seats = readCache('seats', {});
  sealedSince = readCache('sealedSince', {});
}
load();
const saveRing = () => writeCache('ring', [...ring.values()].flat().map((k): Saved => ({ ...k, key: toBase64(k.key) })));
const savePins = () => writeCache('pins', pins);
function setSeats(conversation_id: string, next: Seats) {
  if (seats[conversation_id] === next) return;
  seats[conversation_id] = next;
  writeCache('seats', seats);
}

/** Forgets every key in memory. The saved ones go with clearCache. */
export function clearKeys() {
  account = null;
  ring.clear();
  pins = {};
  seats = {};
  sealedSince = {};
  refused.clear();
  opened.clear();
  changed();
}

// ---- Account key

export const myPublicKey = () => account?.publicKey ?? null;

function adopt(uid: string, secret: Uint8Array) {
  account = { ...openAccount(secret), uid };
  writeCache('account', { uid, secret: toBase64(secret) });
  refused.clear(); // what the old key could not open, this one may
}
const forgetAccount = () => {
  account = null;
  writeCache('account', null);
};

/** After sign-in: uses the key on this device, or makes the first one. Without either, the user must type the code. */
export async function openAccountFor(uid: string, onServer: string | null) {
  const saved = readCache<{ uid: string; secret: string } | null>('account', null);
  if (saved?.uid === uid) adopt(uid, fromBase64(saved.secret));
  else if (onServer) return;
  else adopt(uid, newSecret()); // saved before the server hears of it, so it cannot get lost in between
  if (!onServer) {
    const winner = await convex.mutation(api.keys.setMine, { public_key: account!.publicKey, replace: false });
    if (winner !== account!.publicKey) forgetAccount(); // another device was faster
  }
  changed();
}

/** False when it is not the code of this account. */
export function enterCode(uid: string, code: string, onServer: string) {
  const secret = codeToSecret(code);
  if (!secret || openAccount(secret).publicKey !== onServer) return false;
  adopt(uid, secret);
  writeCache('codeSeen', true);
  changed();
  return true;
}

/** A new account key, for when the code is lost. Old messages stay locked for good. */
export async function startOver(uid: string) {
  const secret = newSecret();
  await convex.mutation(api.keys.setMine, { public_key: openAccount(secret).publicKey, replace: true });
  adopt(uid, secret);
  writeCache('codeSeen', false);
  changed();
}

export function recoveryCode() {
  const saved = readCache<{ secret: string } | null>('account', null);
  return saved && secretToCode(fromBase64(saved.secret));
}
export const codeSeen = () => readCache('codeSeen', false);
export function markCodeSeen() {
  writeCache('codeSeen', true);
  changed();
}

// ---- Other people's public keys

/** Remembers everyone's public key, and notices when it changes: a new phone without the code, or someone in between. */
export function notePeople(people: { user_id: string; public_key: string | null }[]) {
  let news = false;
  for (const { user_id, public_key } of people) {
    if (!public_key || user_id === account?.uid || !account || pins[user_id]?.public_key === public_key) continue;
    pins[user_id] = { ...pins[user_id], public_key, changed: !!pins[user_id] };
    news = true;
  }
  if (!news) return;
  savePins();
  changed();
}
export const pinOf = (user_id: string): Pin | undefined => pins[user_id];
export const isVerified = (user_id: string) => !!pins[user_id]?.verified && pins[user_id].verified === pins[user_id].public_key;
export function setVerified(user_id: string, verified: boolean) {
  pins[user_id] = { ...pins[user_id], verified: verified ? pins[user_id].public_key : undefined };
  savePins();
  changed();
}
export function changeSeen(user_id: string) {
  const pin = pins[user_id];
  if (!pin?.changed) return;
  pins[user_id] = { ...pin, changed: false, verified: isVerified(user_id) ? pin.verified : undefined };
  savePins();
  changed();
}

// ---- Who is in a chat

/** Remembers, the first time a chat is seen, whether it is for two people and who the other one is. */
function noteChats(chats: { id: string; kind: string; other_id: string | null }[]) {
  for (const x of chats) if (!seats[x.id]) setSeats(x.id, x.kind === 'dm' ? { dm: x.other_id ?? '' } : {});
}
/** The user chose these people, so they need no notice. Throws when the server answers with a chat with someone else. */
export function expectPeople(conversation_id: string, people: string[], dm: boolean) {
  const now = seats[conversation_id];
  if (dm) {
    if (now && now.dm !== people[0]) throw new PermanentError('The server opened another chat than the one you chose.');
    return setSeats(conversation_id, { dm: people[0] });
  }
  const known = new Set([account?.uid, ...(now?.known ?? []).filter((x) => !now?.joined?.includes(x)), ...people].filter((x) => x !== undefined));
  const joined = readersOf(conversation_id).filter((x) => !known.has(x));
  setSeats(conversation_id, { known: [...known, ...joined], joined });
  changed();
}
/** Everyone the newest chat key is for: they can read what is written, whatever the member list says. */
export const readersOf = (conversation_id: string) => keysOf(conversation_id).at(-1)?.roster.map((p) => p.user_id) ?? [];
export const joinedOf = (conversation_id: string) => seats[conversation_id]?.joined ?? [];
export function joinedSeen(conversation_id: string) {
  setSeats(conversation_id, { ...seats[conversation_id], joined: [] });
  changed();
}

// ---- Chat keys

const keysOf = (conversation_id: string) => ring.get(conversation_id) ?? [];
function add(key: ChatKey) {
  if (keysOf(key.conversation_id).some((k) => k.epoch === key.epoch)) return;
  ring.set(key.conversation_id, [...keysOf(key.conversation_id), key].sort((a, b) => a.epoch - b.epoch));
}

let queue: Promise<void> = Promise.resolve();
/** Opens the chat keys that are new to this device. */
export const absorb = (rows: Row[]) => (queue = queue.then(() => openAll(rows)).catch((e) => console.warn('Could not open chat keys', e)));

async function openAll(rows: Row[]) {
  const mine = account;
  if (!mine) return;
  const had = new Map([...ring].map(([id, keys]) => [id, keys.at(-1)!.epoch]));
  const isNew = (r: Row) => !refused.has(`${r.conversation_id}:${r.epoch}`) && !keysOf(r.conversation_id).some((k) => k.epoch === r.epoch);
  if (rows.some((r) => !seats[r.conversation_id] && isNew(r))) {
    noteChats(await convex.query(api.conversations.mine, {}));
    if (account !== mine) return;
  }
  const newest = new Map<string, number>();
  for (const r of rows) newest.set(r.conversation_id, Math.max(r.epoch, newest.get(r.conversation_id) ?? 0));
  let since = Date.now();
  let count = 0;
  for (const row of [...rows].sort((a, b) => a.epoch - b.epoch)) {
    const name = `${row.conversation_id}:${row.epoch}`;
    const known = had.get(row.conversation_id) ?? 0;
    if (!isNew(row)) continue;
    try {
      if (row.epoch < known) throw new Error('An old epoch cannot appear later');
      const key = openEpoch(mine, mine.uid, row, row.share);
      const people = seats[row.conversation_id];
      if (!people) throw new Error('Not one of my chats');
      const now = admit(people, mine.uid, row.roster);
      // On a new device, old epochs may hold people who left and keys that were replaced since. Later, any change is news.
      if (known || row.epoch === newest.get(row.conversation_id)) {
        setSeats(row.conversation_id, now);
        notePeople(row.roster);
      }
      add(key);
      count++;
    } catch (e) {
      refused.add(name);
      console.warn(`Chat key ${name} was not accepted`, e);
    }
    if (Date.now() - since > 60) {
      changed();
      await new Promise((r) => setTimeout(r)); // lets the screen move in between
      if (account !== mine) return;
      since = Date.now();
    }
  }
  if (!count) return;
  saveRing();
  changed();
}

/** Just after starting, the account key still waits for the server to confirm it. */
const whenOpen = () =>
  new Promise<void>((resolve, reject) => {
    const check = () => {
      if (!account) return;
      listeners.delete(check);
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      listeners.delete(check);
      reject(new Error('No connection. Try again in a moment.'));
    }, 15_000);
    listeners.add(check);
    check();
  });

export async function chatKey(conversation_id: ChatId, epoch: number) {
  const find = () => keysOf(conversation_id).find((k) => k.epoch === epoch);
  if (!find()) await whenOpen();
  if (!find()) await absorb(await convex.query(api.keys.mine, {}));
  const key = find();
  if (!key) throw new PermanentError('This call started before you joined the chat. You can be in the next one.');
  return key;
}

/** What the server answers when the members of a chat, or their keys, are not those of the chat key. */
const STALE = 'STALE_KEY';

/** Gets the present key of a chat, or makes one for the people who are in it now. */
async function renew(conversation_id: ChatId): Promise<ChatKey | typeof STALE> {
  const mine = account;
  const state = await convex.query(api.keys.state, { conversation_id });
  if (account !== mine) throw new PermanentError('Not signed in');
  if (!state || !mine) throw new PermanentError('You can no longer send messages here.');
  const people = state.people.filter((p): p is typeof p & Person => !!p.public_key);
  if (people.find((p) => p.user_id === mine.uid)?.public_key !== mine.publicKey) throw new PermanentError('Your encryption was reset on another device.');
  if (state.people.length > 1 && people.length < 2) {
    const [other] = state.people.filter((p) => p.user_id !== mine.uid);
    throw new PermanentError(`${other.name} has to open the newest version of the app once before you can write.`);
  }
  // Also when a new key is needed: the ones before it could not be told from made-up ones later.
  await absorb(await convex.query(api.keys.mine, {}));
  if (!seats[conversation_id]) noteChats(await convex.query(api.conversations.mine, {}));
  if (account !== mine) throw new PermanentError('Not signed in');
  const latest = keysOf(conversation_id).at(-1);
  if (state.fresh && latest?.epoch === state.epoch) return latest;
  if (state.epoch < (keysOf(conversation_id).at(-1)?.epoch ?? 0)) throw new Error('The server is behind');
  let made: ReturnType<typeof createEpoch>;
  try {
    if (!seats[conversation_id]) throw new Error('This chat is not in your list.');
    setSeats(conversation_id, admit(seats[conversation_id], mine.uid, people));
    made = createEpoch(mine, mine.uid, conversation_id, state.epoch + 1, people);
  } catch (e) {
    throw new PermanentError(e instanceof Error ? e.message : String(e)); // trying again would not help, and would hold up other chats
  }
  notePeople(people);
  if ((await convex.mutation(api.keys.rotate, { ...made.epoch, conversation_id, shares: made.shares })) === STALE) return STALE;
  if (account !== mine) throw new PermanentError('Not signed in');
  add(made.chatKey);
  saveRing();
  changed();
  return made.chatKey;
}

/** Runs something with the newest chat key. When the server says that key is out of date, makes a new one and tries again. */
export async function withChatKey<T>(conversation_id: ChatId, run: (key: ChatKey, me: Account & { uid: string }) => Promise<T | typeof STALE>): Promise<T> {
  await whenOpen();
  let key: ChatKey | typeof STALE = keysOf(conversation_id).at(-1) ?? STALE;
  for (let tries = 0; tries < 6; tries++) {
    if (key === STALE) key = await renew(conversation_id);
    if (key === STALE) continue;
    if (!account) throw new PermanentError('Not signed in');
    // Whoever compared the numbers wants to know before the next word is sent, not after.
    if (key.roster.some((p) => pins[p.user_id]?.verified && !isVerified(p.user_id))) throw new PermanentError('A security code you had checked has changed. Look at it first.');
    const answer = await run(key, account);
    if (answer !== STALE) return answer as T;
    key = STALE;
  }
  throw new Error('The chat key keeps changing. Trying again soon.');
}

// ---- Reading

/** A message as the screens show it. "locked": no key here. "bad": it failed a check, so it is not shown. */
export type Readable = Partial<Content> & {
  state: 'ok' | 'locked' | 'bad';
  /** What the user must know before believing it. */
  warning?: string;
};
const KINDS = ['text', 'image', 'file', 'voice'];
const text = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : undefined);
const number = (x: unknown) => (typeof x === 'number' && x >= 0 ? x : undefined);

/** Another member may run a changed app, so nothing about the contents is taken for granted. */
const tidy = (c: Content): Readable =>
  KINDS.includes(c?.kind)
    ? { state: 'ok', kind: c.kind, body: text(c.body, 4000), name: text(c.name, 255), mime: text(c.mime, 255), size: number(c.size), ms: number(c.ms), file: text(c.file, 64) }
    : { state: 'bad' };

export function readMessage(conversation_id: string, m: Sent): Readable {
  if (m.deleted_at) return { state: 'ok' };
  if (m.kind !== 'sealed') {
    // From before encryption. Once a chat is encrypted, the server could only be making it up.
    if (m.created_at > (sealedSince[conversation_id] ?? Infinity)) return { state: 'bad' };
    return {
      state: 'ok', warning: 'Not encrypted', kind: m.kind, body: m.body ?? undefined, name: m.media_name ?? undefined, mime: m.media_mime ?? undefined,
      size: m.media_size ?? undefined, ms: m.media_duration_ms ?? undefined,
    };
  }
  const have = opened.get(m.id);
  const about = JSON.stringify([conversation_id, m.epoch, m.sender_id, m.sealed]);
  if (have?.about === about) return withWarning(have, m.sender_id);
  const key = keysOf(conversation_id).find((k) => k.epoch === m.epoch);
  if (!key || !m.sealed) return { state: 'locked' };
  let result: Readable;
  try {
    result = tidy(openMessage(key, m.id, m.sender_id, m.sealed));
    if (m.created_at < (sealedSince[conversation_id] ?? Infinity)) {
      sealedSince[conversation_id] = m.created_at;
      writeCache('sealedSince', sealedSince);
      refreshSoon();
    }
  } catch {
    result = { state: 'bad' };
  }
  const entry = { about, result, author: key.roster.find((p) => p.user_id === m.sender_id)?.public_key };
  opened.set(m.id, entry);
  return withWarning(entry, m.sender_id);
}

/** Written with another key than the person has now: from before they started over, or not from them. */
function withWarning({ result, author }: { result: Readable; author?: string }, sender: string): Readable {
  const pin = pins[sender];
  return result.state === 'ok' && pin && author !== pin.public_key ? { ...result, warning: 'Older security code' } : result;
}

/** Messages are opened while the screen is drawn, so what they change shows a moment later. */
let refreshing = false;
function refreshSoon() {
  if (refreshing) return;
  refreshing = true;
  setTimeout(() => {
    refreshing = false;
    changed();
  });
}
