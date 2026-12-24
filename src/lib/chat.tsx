import { usePaginatedQuery } from 'convex/react';
import type { FunctionReturnType } from 'convex/server';
import { createContext, use, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { convex } from './backend';
import { readCache, writeCache } from './cache';
import { pauseOutbox, resumeOutbox } from './outbox';
import { useLive, useReady } from './session';

export type ChatId = Id<'conversations'>;
export type Conversation = FunctionReturnType<typeof api.conversations.mine>[number];
export type Member = FunctionReturnType<typeof api.conversations.members>[number];
export type Message = FunctionReturnType<typeof api.messages.list>['page'][number];

const BEAT = 60_000;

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
  const conversations = useSaved('conversations', useLive(api.conversations.mine, {}));
  const presence = useLive(api.users.presence, {});
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!ready) return;
    const beat = (online: boolean) => convex.mutation(api.users.seen, { online }).catch(() => {});
    if (AppState.currentState !== 'background') beat(true);
    const timer = setInterval(() => {
      setNow(Date.now());
      if (AppState.currentState !== 'background') beat(true);
    }, BEAT);
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'inactive') return;
      setNow(Date.now());
      beat(state === 'active');
    });
    resumeOutbox();
    return () => {
      clearInterval(timer);
      appState.remove();
      pauseOutbox();
    };
  }, [ready]);

  const value = useMemo(
    () => ({
      conversations,
      // An app that was killed never says goodbye, so two missed beats count as offline.
      online: new Set(presence?.filter((p) => p.online && p.seen_at > now - 2.2 * BEAT).map((p) => p.user_id)),
      lastSeen: new Map(presence?.map((p) => [p.user_id, p.seen_at])),
    }),
    [conversations, presence, now],
  );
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
  return { messages: loaded ? results : saved, loadOlder };
}

const NOBODY: Member[] = [];
export const useMembers = (conversation_id: ChatId) =>
  useSaved(`members:${conversation_id}`, useLive(api.conversations.members, { conversation_id })) ?? NOBODY;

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
