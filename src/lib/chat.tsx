import { usePaginatedQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { convex } from './backend';
import type { Call } from './calls-context';
import { readCache, writeCache } from './cache';
import { absorb, notePeople } from './keys';
import { pauseOutbox, resumeOutbox } from './outbox';
import { useLive, useMe, useReady } from './session';

export type ChatId = Id<'conversations'>;
export type Conversation = FunctionReturnType<typeof api.conversations.mine>[number];
export type Member = FunctionReturnType<typeof api.conversations.members>[number];
export type Message = FunctionReturnType<typeof api.messages.list>['page'][number];

const BEAT = 20_000;
/** Without a beat for this long, someone is offline. Leaves room for one lost beat. */
const GONE = 2.25 * BEAT;

type Value = { conversations: Conversation[] | null; online: Set<string>; lastSeen: Map<string, number> };
const Context = createContext<Value>({ conversations: null, online: new Set(), lastSeen: new Map() });
export const useChats = () => use(Context);

/** The live value, or the copy saved on this phone until it arrives. */
function useSaved<T>(key: string, live: T | undefined): T | null {
  const [saved] = useState(() => readCache<T | null>(key, null));
  useEffect(() => {
    if (live !== undefined) writeCache(key, live);
  }, [key, live]);
  return live ?? saved;
}

export function ChatProvider({ children }: { children: ReactNode }) {
  const ready = useReady();
  const me = useMe();
  const live = useLive(api.conversations.mine, {});
  const conversations = useSaved('conversations', live);
  const presence = useLive(api.users.presence, {});
  const [now, setNow] = useState(() => Date.now());

  const keys = useLive(api.keys.mine, {});
  useEffect(() => {
    if (keys) absorb(keys);
  }, [keys]);

  // Whatever others sent has now reached this phone. Runs again for each newer message.
  const newest = Math.max(0, ...(live ?? []).filter((x) => x.last_message && x.last_message.sender_id !== me).map((x) => x.last_message_at));
  useEffect(() => {
    if (ready && newest) convex.mutation(api.conversations.markDelivered, {}).catch(() => {});
  }, [ready, newest]);

  useEffect(() => {
    if (!ready) return;
    let ahead = 0; // how far the server's clock is ahead of ours
    const tick = () => setNow(Date.now() + ahead);
    const beat = async (online: boolean) => {
      const sent = Date.now();
      const server = await convex.mutation(api.users.seen, { online }).catch(() => null);
      // A slow answer says little about the clock.
      if (server && Date.now() - sent < 5000) ahead = server - Date.now();
      tick();
    };
    if (AppState.currentState !== 'background') beat(true);
    const clock = setInterval(tick, 5000);
    const timer = setInterval(() => {
      if (AppState.currentState !== 'background') beat(true);
    }, BEAT);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'inactive') return;
      beat(state === 'active');
    });
    resumeOutbox();
    return () => {
      clearInterval(clock);
      clearInterval(timer);
      appState.remove();
      pauseOutbox();
    };
  }, [ready]);

  // An app that was closed or lost its connection never says goodbye. As text, so that the
  // screens refresh only when someone comes or goes, and not on every tick.
  const onlineIds = presence?.filter((p) => p.online && p.seen_at > now - GONE).map((p) => p.user_id).sort().join(' ') ?? '';
  const online = useMemo(() => new Set(onlineIds.split(' ')), [onlineIds]);
  const lastSeen = useMemo(() => new Map(presence?.map((p) => [p.user_id, p.seen_at])), [presence]);
  const value = useMemo(() => ({ conversations, online, lastSeen }), [conversations, online, lastSeen]);
  return <Context value={value}>{children}</Context>;
}

const PAGE = 50;

/** Newest first. Shows the saved copy at once, then stays live. */
export function useMessages(conversation_id: ChatId) {
  const cacheKey = `messages:${conversation_id}`;
  const ready = useReady();
  const { results, status, loadMore } = usePaginatedQuery(api.messages.list, ready ? { conversation_id } : 'skip', { initialNumItems: PAGE });
  const [saved] = useState(() => readCache<Message[]>(cacheKey, []));
  const loaded = status !== 'LoadingFirstPage';
  useEffect(() => {
    if (loaded) writeCache(cacheKey, results.slice(0, PAGE));
  }, [cacheKey, loaded, results]);
  const loadOlder = useCallback(() => {
    if (status === 'CanLoadMore') loadMore(PAGE);
  }, [status, loadMore]);
  /** False when there are older messages than these. */
  const complete = loaded ? status === 'Exhausted' : saved.length < PAGE;
  return { messages: loaded ? results : saved, complete, loadOlder };
}

const NO_CALLS: Call[] = [];
export const useCallHistory = (conversation_id: ChatId) =>
  useSaved(`calls:${conversation_id}`, useLive(api.calls.history, { conversation_id })) ?? NO_CALLS;

const NOBODY: Member[] = [];
export function useMembers(conversation_id: ChatId) {
  const live = useLive(api.conversations.members, { conversation_id });
  useEffect(() => {
    if (live) notePeople(live);
  }, [live]);
  return useSaved(`members:${conversation_id}`, live) ?? NOBODY;
}

const TYPING_MS = 6000;

/** Who else is typing, plus a function to call on every keystroke. */
export function useTyping(conversation_id: ChatId) {
  const rows = useLive(api.conversations.typing, { conversation_id });
  const [now, setNow] = useState(0);
  const lastSent = useRef(0);
  useEffect(() => {
    setNow(Date.now());
    if (!rows?.length) return;
    const timer = setTimeout(() => setNow(Date.now()), TYPING_MS + 100);
    return () => clearTimeout(timer);
  }, [rows]);

  const sendTyping = useCallback(
    (typing: boolean) => {
      const at = Date.now();
      if (typing ? at - lastSent.current < TYPING_MS / 2 : !lastSent.current) return;
      lastSent.current = typing ? at : 0;
      convex.mutation(api.conversations.setTyping, { conversation_id, typing }).catch(() => {});
    },
    [conversation_id],
  );
  return { typing: (rows ?? []).filter((r) => r.at > now - TYPING_MS).map((r) => r.user_id), sendTyping };
}
