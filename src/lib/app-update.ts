// The app updates itself in two ways:
// - Most changes are JavaScript only. They download by themselves and need a restart of the app.
// - A change to native code needs a new APK. The app downloads it and Android asks before installing it.
// .github/workflows/android.yml decides which of the two a push becomes. Browsers just load the newest page.
import { File, Directory, Paths } from 'expo-file-system';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState, Platform } from 'react-native';

export type AppUpdate =
  | { step: 'restart' }
  | { step: 'available' | 'install'; build: number; size: number }
  | { step: 'downloading'; build: number; size: number; progress: number };

const NEWEST = 'https://github.com/Mutiur03/chat/releases/latest/download';
const HOUR = 3_600_000;

// The development app always runs the code on the computer, and browsers have none of these modules.
/* eslint-disable @typescript-eslint/no-require-imports */
const native = __DEV__ || Platform.OS === 'web' ? null : {
  Updates: require('expo-updates') as typeof import('expo-updates'),
  Application: require('expo-application') as typeof import('expo-application'),
};
/* eslint-enable @typescript-eslint/no-require-imports */

/** Null where the app cannot update itself. */
export const VERSION = native && `${native.Application.nativeApplicationVersion} (${native.Application.nativeBuildVersion}), ${native.Updates.createdAt?.toLocaleString() ?? ''}`;

let update: AppUpdate | null = null;
const listeners = new Set<() => void>();
function set(next: AppUpdate | null) {
  update = next;
  listeners.forEach((l) => l());
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
export const useAppUpdate = () => useSyncExternalStore(subscribe, () => update, () => null);

let checking: Promise<AppUpdate | null> | null = null;
export function checkForUpdate() {
  checking ??= check().finally(() => (checking = null));
  return checking;
}

async function check() {
  if (!native || update) return update;
  let failed: unknown;
  if (Platform.OS === 'android') {
    // GitHub not answering must not keep the other kind of update away.
    const newest = await newestApk().catch((e) => void (failed = e));
    if (newest && newest.build > Number(native.Application.nativeBuildVersion)) {
      set({ step: apk(newest.build).size === newest.size ? 'install' : 'available', build: newest.build, size: newest.size });
      return update;
    }
    if (!failed && folder().exists) folder().delete(); // the APK this app was installed from
  }
  if ((await native.Updates.checkForUpdateAsync()).isAvailable) {
    await native.Updates.fetchUpdateAsync();
    set({ step: 'restart' });
  } else if (failed) throw failed;
  return update;
}

async function newestApk(): Promise<{ build: number; size: number } | null> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), 8000); // some of GitHub's servers cannot be reached from every network
  try {
    const res = await fetch(`${NEWEST}/version.json`, { cache: 'no-store', signal: abort.signal });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error();
    return await res.json();
  } catch {
    throw new Error('Could not check for updates. Try again later.');
  } finally {
    clearTimeout(timer);
  }
}

/** Looks when the app opens or comes back to the screen, at most once an hour. */
export function useUpdateChecks() {
  useEffect(() => {
    if (!native) return;
    let last = 0;
    const look = () => {
      if (Date.now() - last < HOUR) return;
      last = Date.now();
      checkForUpdate().catch((e) => {
        last = 0;
        console.warn('Could not check for updates', e);
      });
    };
    look();
    const subscription = AppState.addEventListener('change', (state) => state === 'active' && look());
    return () => subscription.remove();
  }, []);
}

const folder = () => new Directory(Paths.cache, 'app-update');
const apk = (build: number) => new File(folder(), `chat-${build}.apk`);

/** The next step of the update that was found. */
export async function applyUpdate() {
  if (!native || !update || update.step === 'downloading') return;
  if (update.step === 'restart') return native.Updates.reloadAsync();
  const { build, size } = update;
  const file = apk(build);
  if (!file.exists || file.size !== size) await download(file, build, size);
  // Android checks that the APK is signed by us before it replaces the app.
  const { startActivityAsync } = await import('expo-intent-launcher');
  await startActivityAsync('android.intent.action.VIEW', {
    data: file.contentUri, type: 'application/vnd.android.package-archive', flags: 1, // may read the file
  });
}

// ponytail: a broken download starts again from zero. Resume it if people on slow connections get stuck.
async function download(file: File, build: number, size: number) {
  set({ step: 'downloading', build, size, progress: 0 });
  try {
    if (folder().exists) folder().delete();
    folder().create({ intermediates: true });
    let shown = 0;
    await File.createDownloadTask(`${NEWEST.replace('latest/download', `download/build-${build}`)}/chat.apk`, file, {
      onProgress: ({ bytesWritten }) => {
        const progress = bytesWritten / size;
        if (progress - shown < 0.01) return;
        shown = progress;
        set({ step: 'downloading', build, size, progress: Math.min(progress, 1) });
      },
    }).downloadAsync();
    if (file.size !== size) throw new Error('The download was cut off. Try again.');
    set({ step: 'install', build, size });
  } catch (e) {
    set({ step: 'available', build, size });
    throw e;
  }
}
