// Encrypts files before they leave this device, in pieces so that a big one never has to fit in memory.
import { AESEncryptionKey, AESSealedData, aesDecryptAsync, aesEncryptAsync } from 'expo-crypto';
import { File, FileMode, Paths } from 'expo-file-system';
import { fromBase64, PIECE, pieceNonce, pieces, randomBytes, TAG, toBase64 } from './crypto';

const seal = async (key: AESEncryptionKey, plain: Uint8Array, index: number, last: boolean) =>
  (await (await aesEncryptAsync(plain, key, { nonce: { bytes: pieceNonce(index, last) } })).ciphertext({ includeTag: true, encoding: 'bytes' })) as Uint8Array<ArrayBuffer>;
const open = async (key: AESEncryptionKey, piece: Uint8Array, index: number, last: boolean) =>
  (await aesDecryptAsync(AESSealedData.fromParts(pieceNonce(index, last), piece, TAG), key)) as Uint8Array<ArrayBuffer>;

async function copy(from: File, to: File, size: number, change: (piece: Uint8Array, index: number, last: boolean) => Promise<Uint8Array>) {
  to.create({ overwrite: true });
  const input = from.open(FileMode.ReadOnly);
  const output = to.open(FileMode.ReadWrite);
  try {
    const count = Math.max(1, Math.ceil(from.size / size));
    for (let i = 0; i < count; i++) await output.writeBytes(await change(await input.readBytes(size), i, i === count - 1));
  } finally {
    input.close();
    output.close();
  }
}
const bytesOf = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

/** `secret` opens the sealed copy again. It travels inside the message. */
export async function sealFile(file: File) {
  const secret = randomBytes(32);
  const key = await AESEncryptionKey.import(secret);
  const sealed = new File(Paths.cache, `sealed-${Date.now()}`);
  try {
    await copy(file, sealed, PIECE, (piece, i, last) => seal(key, piece, i, last));
  } catch (e) {
    if (sealed.exists) sealed.delete();
    throw e;
  }
  return { sealed, secret: toBase64(secret) };
}
export async function openSealedFile(sealed: File, to: File, secret: string) {
  const key = await AESEncryptionKey.import(fromBase64(secret));
  await copy(sealed, to, PIECE + TAG, (piece, i, last) => open(key, piece, i, last));
}

// The same for a browser, where files are blobs.
export async function sealBlob(blob: Blob) {
  const secret = randomBytes(32);
  const key = await AESEncryptionKey.import(secret);
  const parts: BlobPart[] = [];
  const count = pieces(blob.size);
  for (let i = 0; i < count; i++) parts.push(new Blob([await seal(key, await bytesOf(blob.slice(i * PIECE, (i + 1) * PIECE)), i, i === count - 1)]));
  return { sealed: new Blob(parts), secret: toBase64(secret) };
}
export async function openSealedBlob(blob: Blob, secret: string, mime?: string) {
  const key = await AESEncryptionKey.import(fromBase64(secret));
  const size = PIECE + TAG;
  const parts: BlobPart[] = [];
  const count = Math.max(1, Math.ceil(blob.size / size));
  for (let i = 0; i < count; i++) parts.push(new Blob([await open(key, await bytesOf(blob.slice(i * size, (i + 1) * size)), i, i === count - 1)]));
  return new Blob(parts, { type: mime });
}
