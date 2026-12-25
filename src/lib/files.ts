// Chat files and profile photos. The server wants our login for every download, so a screen
// never gets a link: it gets a copy of the file on this phone. Chat files arrive encrypted and need
// the `secret` from their message.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { Directory, File, Paths } from 'expo-file-system';
import { useEffect, useMemo, useState } from 'react';
import { Platform } from 'react-native';
import { auth, PermanentError } from './backend';
import { openSealedBlob, openSealedFile } from './sealed-files';

export type FileRef = { key: string; name?: string; mime?: string; secret?: string };

const web = Platform.OS === 'web';
const SITE = process.env.EXPO_PUBLIC_CONVEX_SITE_URL ?? process.env.EXPO_PUBLIC_CONVEX_URL!.replace('.convex.cloud', '.convex.site');
const folder = () => new Directory(Paths.cache, 'files');
// ponytail: a browser keeps every file it opened in memory until the page closes. Drop the oldest if that grows.
const inBrowser = new Map<string, string>();
const loading = new Map<string, Promise<string>>();

/** Copies are kept by file and secret, so that the server cannot pass one file off as another. */
const placeOf = (key: string, secret?: string) => (secret ? `${key}-${bytesToHex(sha256(utf8ToBytes(secret))).slice(0, 32)}` : key);
const target = (key: string, name: string) => new File(folder(), key, name.replace(/[\\/:*?"<>|]/g, '_').replace(/^\.+/, '_'));

/** The copy we already have, if any. */
function saved(key: string, name: string) {
  if (web) return inBrowser.get(key) ?? null;
  const file = target(key, name);
  return file.exists ? file.uri : null;
}

/** Downloading it again would give the same. */
const cannotOpen = (e: unknown): never => {
  console.warn('Could not open a file', e);
  throw new PermanentError('This file is damaged or was changed on the way.');
};

async function download({ key, name = 'photo', mime, secret }: FileRef) {
  const user = auth.currentUser;
  if (!user) throw new PermanentError('Not signed in');
  if (!/^\w+$/.test(key)) throw new PermanentError('This file is no longer available.');
  const place = placeOf(key, secret);
  const url = `${SITE}/file/${key}`;
  const headers = { Authorization: `Bearer ${await user.getIdToken()}` };
  if (web) {
    const res = await fetch(url, { headers });
    if (res.status === 404) throw new PermanentError('This file is no longer available.');
    if (!res.ok) throw new Error(`Download failed (${res.status})`);
    const blob = await res.blob();
    const uri = URL.createObjectURL(secret ? await openSealedBlob(blob, secret, mime).catch(cannotOpen) : blob);
    if (auth.currentUser !== user) throw new PermanentError('Not signed in');
    inBrowser.set(place, uri);
    return uri;
  }
  const file = target(place, name);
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
  if (secret) {
    const plain = new File(file.parentDirectory, `${name.length}.open`);
    try {
      await openSealedFile(part, plain, secret).catch(cannotOpen);
    } finally {
      part.delete();
    }
    await plain.move(file);
  } else await part.move(file);
  return file.uri;
}

/** Downloads a file once and returns where the copy is. */
export async function fetchFile(ref: FileRef) {
  const { name = 'photo' } = ref;
  const place = placeOf(ref.key, ref.secret);
  const have = saved(place, name);
  if (have) return have;
  let job = loading.get(place);
  if (!job) {
    job = download(ref).finally(() => loading.delete(place));
    loading.set(place, job);
  }
  return job;
}

/** The same for a screen: null until the copy is there. Keeps trying while offline. */
export function useFile(ref: FileRef | null) {
  const { key, name = 'photo', mime, secret } = ref ?? {};
  const place = useMemo(() => key && placeOf(key, secret), [key, secret]);
  const have = useMemo(() => (place ? saved(place, name) : null), [place, name]);
  const [got, setGot] = useState<{ place: string; uri: string } | null>(null);
  useEffect(() => {
    if (!key || !place || have) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current = true;
    const load = (wait: number) =>
      fetchFile({ key, name, mime, secret }).then(
        (uri) => current && setGot({ place, uri }),
        (e) => {
          if (current && !(e instanceof PermanentError)) timer = setTimeout(load, wait, Math.min(wait * 2, 60_000));
        },
      );
    load(3000);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [key, place, name, mime, secret, have]);
  return have ?? (got && got.place === place ? got.uri : null);
}

/** On sign-out: the next person on this phone must not find them. */
export function clearFiles() {
  inBrowser.forEach((uri) => URL.revokeObjectURL(uri));
  inBrowser.clear();
  if (!web && folder().exists) folder().delete();
}
