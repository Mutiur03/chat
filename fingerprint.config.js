const { readFileSync } = require('node:fs');

// Files that change the APK but that Expo does not count by itself. A change here means a new APK, not just an update.
// As contents, because Expo skips app.config.ts when it is given as a file.
/** @type {import('@expo/fingerprint').Config} */
module.exports = {
  extraSources: ['app.config.ts', 'public/dialtone.mp3', 'assets/android-icon-monochrome.png'].map((id) => ({
    type: 'contents', id, contents: readFileSync(id), reasons: ['in the APK'],
  })),
};
