import 'expo-sqlite/localStorage/install';
import { ConvexReactClient } from 'convex/react';
import { ConvexError } from 'convex/values';
import { getRandomValues } from 'expo-crypto';
import { FirebaseError, initializeApp } from 'firebase/app';
import * as FirebaseAuth from 'firebase/auth';
import { Platform } from 'react-native';

// Hermes has no crypto object. This is the phone's own secure random source.
if (!globalThis.crypto?.getRandomValues) Object.assign(globalThis, { crypto: { ...globalThis.crypto, getRandomValues } });

const url = process.env.EXPO_PUBLIC_CONVEX_URL;
const apiKey = process.env.EXPO_PUBLIC_FIREBASE_API_KEY;
const projectId = process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID;
if (!url || !apiKey || !projectId) throw new Error('Copy .env.example to .env.local and fill in the Convex and Firebase values');

export const convex = new ConvexReactClient(url, { unsavedChangesWarning: false });

// Only Firebase's phone build has this function, so its shared types leave it out.
const { getReactNativePersistence } = FirebaseAuth as unknown as {
  getReactNativePersistence: (storage: object) => FirebaseAuth.Persistence;
};
export const auth = FirebaseAuth.initializeAuth(initializeApp({ apiKey, projectId }), {
  persistence:
    Platform.OS === 'web'
      ? FirebaseAuth.browserLocalPersistence
      : getReactNativePersistence({
          getItem: async (key: string) => localStorage.getItem(key),
          setItem: async (key: string, value: string) => localStorage.setItem(key, value),
          removeItem: async (key: string) => localStorage.removeItem(key),
        }),
});

/** Thrown when retrying the same request cannot help. */
export class PermanentError extends Error {}

const FIREBASE: Record<string, string> = {
  'auth/invalid-credential': 'Wrong email or password.',
  'auth/email-already-in-use': 'This email already has an account. Sign in instead.',
  'auth/invalid-email': 'Enter a valid email address.',
  'auth/weak-password': 'Choose a stronger password.',
  'auth/too-many-requests': 'Too many tries. Wait a few minutes and try again.',
  'auth/user-disabled': 'This account is disabled.',
  'auth/network-request-failed': 'No connection. Check your internet and try again.',
};

export function errorText(e: unknown) {
  if (e instanceof ConvexError) return String(e.data);
  if (e instanceof FirebaseError) return FIREBASE[e.code] ?? 'Something went wrong';
  if (e instanceof Error && !e.message.startsWith('[CONVEX')) return e.message;
  return 'Something went wrong';
}
