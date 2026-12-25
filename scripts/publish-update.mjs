// Sends the current JavaScript to installed apps that have the same native code. GitHub runs this (android.yml).
//   APP_VARIANT=release RUNTIME_VERSION=<hash> node scripts/publish-update.mjs [--dry-run]
// To undo an update, revert the commit and push: apps only take an update that is newer than theirs.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const runtimeVersion = process.env.RUNTIME_VERSION;
if (!runtimeVersion || process.env.APP_VARIANT !== 'release') throw new Error('Set RUNTIME_VERSION and APP_VARIANT=release');
const tag = `ota-${runtimeVersion}`;
const files = `https://github.com/Mutiur03/chat/releases/download/${tag}`;
const run = (command, ...args) => execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 1e8 });
const expo = (...args) => run(process.execPath, 'node_modules/expo/bin/cli', ...args);

rmSync('dist', { recursive: true, force: true });
expo('export', '--platform', 'android', '--output-dir', 'dist');
mkdirSync('dist/upload');
const { bundle, assets } = JSON.parse(readFileSync('dist/metadata.json', 'utf8')).fileMetadata.android;

const TYPES = { png: 'image/png', jpg: 'image/jpeg', ttf: 'font/ttf', otf: 'font/otf', mp3: 'audio/mpeg', json: 'application/json' };
const names = new Set();
function describe(path, contentType) {
  const data = readFileSync(`dist/${path}`);
  const sha = createHash('sha256').update(data).digest();
  const name = sha.toString('hex'); // the same file in two updates is uploaded once
  names.add(name);
  copyFileSync(`dist/${path}`, `dist/upload/${name}`);
  return { hash: sha.toString('base64url'), key: createHash('md5').update(data).digest('hex'), contentType, url: `${files}/${name}` };
}

const manifest = {
  id: randomUUID(),
  createdAt: new Date().toISOString(),
  runtimeVersion,
  launchAsset: describe(bundle, 'application/javascript'),
  assets: assets.map(({ path, ext }) => ({
    ...describe(path, TYPES[ext] ?? 'application/octet-stream'),
    key: path.split(/[\\/]/).pop(), // the bundle asks for a file by its exported name
    fileExtension: `.${ext}`,
  })),
  metadata: {},
  extra: { expoClient: JSON.parse(expo('config', '--json', '--type', 'public')) },
};
writeFileSync('dist/manifest.json', JSON.stringify(manifest));

if (process.argv.includes('--dry-run')) {
  console.log(`Would publish ${names.size} files to ${tag}`);
} else {
  const there = new Set(JSON.parse(run('gh', 'release', 'view', tag, '--json', 'assets')).assets.map((a) => a.name));
  const missing = [...names].filter((name) => !there.has(name)).map((name) => `dist/upload/${name}`);
  if (missing.length) run('gh', 'release', 'upload', tag, ...missing);
  // Last, so that no app hears of an update whose files are not there yet.
  run('gh', 'release', 'upload', tag, 'dist/manifest.json', '--clobber');
  console.log(`Published ${manifest.id} to ${tag}, ${missing.length} new files`);
}
