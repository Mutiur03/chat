import * as DocumentPicker from 'expo-document-picker';
import { File, UploadType } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import * as Sharing from 'expo-sharing';
import { Platform } from 'react-native';
import { api } from '../../convex/_generated/api';
import type { Id } from '../../convex/_generated/dataModel';
import { convex, PermanentError } from './backend';
import { fetchFile } from './files';

export type LocalFile = { uri: string; name: string; mime: string; durationMs?: number };

const MAX_BYTES = 50 * 1024 * 1024;

export async function pickImage(from: 'library' | 'camera', square = false): Promise<LocalFile | null> {
  if (from === 'camera') {
    const { granted } = await ImagePicker.requestCameraPermissionsAsync();
    if (!granted) throw new Error('Allow camera access in Settings to take photos.');
  }
  const options: ImagePicker.ImagePickerOptions = {
    mediaTypes: ['images'],
    quality: 0.7,
    allowsEditing: square,
    aspect: square ? [1, 1] : undefined,
  };
  const result = await (from === 'camera'
    ? ImagePicker.launchCameraAsync(options)
    : ImagePicker.launchImageLibraryAsync(options));
  const asset = result.assets?.[0];
  return asset ? { uri: asset.uri, name: asset.fileName ?? 'photo.jpg', mime: asset.mimeType ?? 'image/jpeg' } : null;
}

export async function pickDocument(): Promise<LocalFile | null> {
  const result = await DocumentPicker.getDocumentAsync({ copyToCacheDirectory: true });
  const asset = result.assets?.[0];
  return asset ? { uri: asset.uri, name: asset.name, mime: asset.mimeType ?? 'application/octet-stream' } : null;
}

/** Uploads to the chat, or as a profile photo when no chat is given. */
export async function upload(file: LocalFile, conversation_id?: Id<'conversations'>): Promise<Id<'_storage'>> {
  const web = Platform.OS === 'web' ? await (await fetch(file.uri)).blob() : null;
  const native = web ? null : new File(file.uri);
  if (native && !native.exists) throw new PermanentError('The file is no longer on this phone.');
  const size = web?.size ?? native?.size ?? 0;
  if (size > MAX_BYTES) throw new PermanentError('Files can be up to 50 MB.');
  // Recorders and pickers may add parameters ("audio/webm;codecs=opus") that storage does not need.
  const mime = file.mime.split(';')[0];

  const url = await convex.mutation(api.messages.uploadUrl, { conversation_id });
  const headers = { 'Content-Type': mime };
  const { status, body } = native
    ? await native.upload(url, { httpMethod: 'POST', uploadType: UploadType.BINARY_CONTENT, headers })
    : await fetch(url, { method: 'POST', body: web, headers }).then(async (r) => ({ status: r.status, body: await r.text() }));
  if (status !== 200) throw new Error(`Upload failed (${status})`);
  return JSON.parse(body).storageId as Id<'_storage'>;
}

/** Hands a chat file to the system's open/share sheet, or to the browser's downloads. */
export async function openFile(key: string, name: string, mime?: string | null) {
  const uri = await fetchFile(key, name);
  if (Platform.OS !== 'web') return Sharing.shareAsync(uri, { mimeType: mime ?? undefined });
  // Never opened in a tab: a web page someone sent would then run as part of this app.
  const link = Object.assign(document.createElement('a'), { href: uri, download: name });
  link.click();
}
