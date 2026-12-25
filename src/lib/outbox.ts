// Messages waiting to be sent. Saved on the phone, so they survive going offline or closing the app.
import { ConvexError } from 'convex/values';
import { useSyncExternalStore } from 'react';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { readCache, writeCache } from './cache';
import { sealMessage } from './crypto';
import { withChatKey } from './keys';
import { uploadSealed, type LocalFile, type Uploaded } from './media';
import { convex, errorText, PermanentError } from './backend';

export type Kind = 'text' | 'image' | 'file' | 'voice';
export type Pending = {
  id: string;
  conversation_id: Id<'conversations'>;
  kind: Kind;
  body: string | null;
  file?: LocalFile;
  sent_file?: Uploaded;
  created_at: number;
  error?: string;
};

let items: Pending[] = readCache<Pending[]>('outbox', []);
let running = false;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();

function set(next: Pending[]) {
  items = next;
  writeCache('outbox', items);
  listeners.forEach((l) => l());
}
/** False once the user signed out or deleted it. */
const waiting = (id: string) => items.some((i) => i.id === id);
const patch = (id: string, change: Partial<Pending>) =>
  set(items.map((i) => (i.id === id ? { ...i, ...change } : i)));

export const useOutbox = () =>
  useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => items,
    () => items,
  );

export function enqueue(item: Pending) {
  set([...items, item]);
  flushOutbox();
}
export function retry(id: string) {
  patch(id, { error: undefined });
  flushOutbox();
}
export const discard = (id: string) => set(items.filter((i) => i.id !== id));
export function clearOutbox() {
  clearTimeout(timer);
  set([]);
}

async function send(item: Pending) {
  let { sent_file } = item;
  try {
    if (item.file && !sent_file) {
      sent_file = await uploadSealed(item.file, item.conversation_id);
      if (!waiting(item.id)) throw new PermanentError('No longer waiting');
      patch(item.id, { sent_file });
    }
    // Offline, this waits for the connection. A repeat of a message that got through does nothing.
    await withChatKey(item.conversation_id, (key, me) => {
      if (!waiting(item.id)) throw new PermanentError('No longer waiting');
      return convex.mutation(api.messages.send, {
        id: item.id,
        conversation_id: item.conversation_id,
        epoch: key.epoch,
        sealed: sealMessage(me, me.uid, key, item.id, {
          kind: item.kind,
          body: item.body ?? undefined,
          name: item.file?.name,
          mime: item.file?.mime,
          ms: item.file?.durationMs,
          size: sent_file?.size,
          file: sent_file?.secret,
        }),
        media_key: sent_file?.key,
      });
    });
  } catch (e) {
    // The server answered and said no. Anything else is connection trouble.
    const refused = e instanceof ConvexError || (e instanceof Error && e.message.startsWith('[CONVEX'));
    throw refused ? new PermanentError(errorText(e)) : e;
  }
}

/** Sending waits until we are signed in to the server. */
let paused = true;
export const pauseOutbox = () => {
  paused = true;
};
export const resumeOutbox = () => {
  paused = false;
  flushOutbox();
};

/** Sends in order. Connection trouble retries by itself; refused messages wait for the user. */
async function flushOutbox() {
  if (running || paused) return;
  running = true;
  clearTimeout(timer);
  try {
    let next: Pending | undefined;
    while (!paused && (next = items.find((i) => !i.error))) {
      const { id } = next;
      try {
        await send(next);
        discard(id);
      } catch (e) {
        if (!(e instanceof PermanentError)) {
          timer = setTimeout(flushOutbox, 5000);
          return;
        }
        patch(id, { error: e.message });
      }
    }
  } finally {
    running = false;
  }
}
