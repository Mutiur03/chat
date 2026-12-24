import { ConvexProviderWithAuth, useConvexAuth, useQuery, type OptionalRestArgsOrSkip } from 'convex/react';
import type { FunctionReference } from 'convex/server';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { createContext, use, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api } from '../../convex/_generated/api';
import { auth, convex } from './backend';

type Value = { user: User | null; loading: boolean };
const Context = createContext<Value>({ user: null, loading: true });
export const useSession = () => use(Context);
/** The signed-in user's id. Only for screens behind sign-in. */
export const useMe = () => useSession().user?.uid ?? '';

/** The name typed at sign-up. Firebase reports the new login before a name can be stored on it. */
let signUpName: string | undefined;
export const setSignUpName = (name: string) => {
  signUpName = name;
};

export function SessionProvider({ children }: { children: ReactNode }) {
  const [value, setValue] = useState<Value>({ user: null, loading: true });
  // Fires once with the stored login, also when offline, then on every change.
  useEffect(() => onAuthStateChanged(auth, (user) => setValue({ user, loading: false })), []);
  return (
    <Context value={value}>
      <ConvexProviderWithAuth client={convex} useAuth={useFirebaseToken}>
        <ReadyProvider>{children}</ReadyProvider>
      </ConvexProviderWithAuth>
    </Context>
  );
}

function useFirebaseToken() {
  const { user, loading } = useSession();
  const fetchAccessToken = useCallback(
    async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
      while (user && auth.currentUser === user) {
        try {
          return await user.getIdToken(forceRefreshToken);
        } catch (e) {
          // Offline is not signed out: answering null here would end the session.
          if ((e as { code?: string }).code !== 'auth/network-request-failed') return null;
          await new Promise((r) => setTimeout(r, 5000));
        }
      }
      return null;
    },
    [user],
  );
  return useMemo(() => ({ isLoading: loading, isAuthenticated: !!user, fetchAccessToken }), [loading, user, fetchAccessToken]);
}

const Ready = createContext(false);
/** True once the server knows who we are and our profile exists. False while starting up offline. */
export const useReady = () => use(Ready);

function ReadyProvider({ children }: { children: ReactNode }) {
  const { user } = useSession();
  const { isAuthenticated } = useConvexAuth();
  const [readyFor, setReadyFor] = useState<string | null>(null);
  useEffect(() => {
    if (!isAuthenticated || !user) return;
    let current = true;
    convex.mutation(api.users.ensure, { name: signUpName ?? user.displayName ?? undefined }).then(
      () => {
        signUpName = undefined;
        if (current) setReadyFor(user.uid);
      },
      (e) => console.warn('Could not open the profile', e),
    );
    return () => {
      current = false;
    };
  }, [isAuthenticated, user]);
  return <Ready value={isAuthenticated && !!user && readyFor === user.uid}>{children}</Ready>;
}

/** A live query that waits until we are signed in. Undefined while loading or offline at start. */
export function useLive<Q extends FunctionReference<'query'>>(query: Q, args: Q['_args']): Q['_returnType'] | undefined {
  const ready = useReady();
  return useQuery(query, ...([ready ? args : 'skip'] as OptionalRestArgsOrSkip<Q>));
}
