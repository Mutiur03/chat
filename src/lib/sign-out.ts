import { signOut } from 'firebase/auth';
import { auth } from './backend';
import { clearCache } from './cache';
import { clearFiles } from './files';
import { clearKeys } from './keys';
import { clearOutbox } from './outbox';

/** Signs out and leaves nothing behind on this device: no messages, files or keys. */
export async function wipeAndSignOut() {
  clearOutbox();
  await signOut(auth);
  wipe();
}
export function wipe() {
  clearOutbox();
  clearKeys();
  clearCache();
  clearFiles();
}
