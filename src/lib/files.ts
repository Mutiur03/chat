// Chat files and profile photos. The server wants our login for every download, so a screen
// never gets a link: it gets a copy of the file on this phone.
import { Directory, File, Paths } from 'expo-file-system';
import { useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { auth, PermanentError } from './backend';

const web = Platform.OS === 'web';
const SITE = process.env.EXPO_PUBLIC_CONVEX_URL!.replace('.convex.cloud', '.convex.site');
const folder = () => new Directory(Paths.cache, 'files');
// ponytail: a browser keeps every file it opened in memory until the page closes. Drop the oldest if that grows.
const inBrowser = new Map<string, string>();
const loading = new Map<string, Promise<string>>();

const target = (key: string, name: string) => new File(folder(), key, name.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '_'));

/** The copy we already have, if any. */
function saved(key: string, name: string) {
  if (web) return inBrowser.get(key) ?? null;
  const file = target(key, name);
  return file.exists ? file.uri : null;
}

async function download(key: string, name: string) {
  const user = auth.currentUser;
  if (!user) throw new PermanentError('Not signed in');
  const url = `${SITE}/file/${key}`;
  const headers = { Authorization: `Bearer ${await user.getIdToken()}` };
  if (web) {
    const res = await fetch(url, { headers });
    if (res.status === 404) throw new PermanentError('This file is no longer available.');
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const uri = URL.createObjectURL(await res.blob());
    if (auth.currentUser !== user) throw new PermanentError('Not signed in');
    inBrowser.set(key, uri);
    return uri;
  }
  const file = target(key, name);
  file.parentDirectory.create({ intermediates: true, idempotent: true });
  // Under another name until it is complete, so a broken download is never taken for the file.
  const part = new File(file.parentDirectory, `${name.length}.part`);
  try {
    await File.downloadFileAsync(url, part, { headers, idempotent: true });
  } catch (e) {
    if (/status:? 404/.test(String(e))) throw new PermanentError('This file is no longer available.');
    throw e;
  }
  if (auth.currentUser !== user) {
    part.delete();
    throw new PermanentError('Not signed in');
  }
  await part.move(file);
  return file.uri;
}

/** Downloads a file once and returns where the copy is. */
export async function fetchFile(key: string, name = 'photo') {
  const have = saved(key, name);
  if (have) return have;
  let job = loading.get(key);
  if (!job) {
    job = download(key, name).finally(() => loading.delete(key));
    loading.set(key, job);
  }
  return job;
}

/** The same for a screen: null until the copy is there. Keeps trying while offline. */
export function useFile(key: string | null | undefined, name = 'photo') {
  const have = useMemo(() => (key ? saved(key, name) : null), [key, name]);
  const [got, setGot] = useState<{ key: string; uri: string } | null>(null);
  useEffect(() => {
    if (!key || have) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    const load = (wait: number) =>
      fetchFile(key, name).then(
        (uri) => current && setGot({ key, uri }),
        (e) => {
          if (current && !(e instanceof PermanentError)) timer = setTimeout(load, wait, Math.min(wait * 2, 60_000));
        },
      );
    load(3000);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, name, have]);
  return have ?? (got && got.key === key ? got.uri : null);
}

/** On sign-out: the next person on this phone must not find them. */
export function clearFiles() {
  inBrowser.forEach((uri) => URL.revokeObjectURL(uri));
  inBrowser.clear();
  if (!web && folder().exists) folder().delete();
}
