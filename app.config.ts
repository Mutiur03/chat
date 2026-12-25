import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { ExpoConfig } from 'expo/config';
import { withAppBuildGradle, withDangerousMod, type ConfigPlugin } from 'expo/config-plugins';

// GitHub builds the app people use with APP_VARIANT=release. Everything else is the development app: it loads its
// code from this computer, and has its own id so both can be on one phone.
const RELEASE = process.env.APP_VARIANT === 'release';
const APP_ID = `com.personal.chat${RELEASE ? '' : '.dev'}`; // change before the first store upload; it is permanent after that
const SCHEME = RELEASE ? 'chat' : 'chat-dev';
const CAMERA = 'Used for video calls and for taking photos to send.';
const MICROPHONE = 'Used for calls and voice messages.';
const PHOTOS = 'Used to send photos and set your profile photo.';
// Android notifications need this file from Firebase. Without it the app still builds and runs.
// It lists the app ids it is for, and the build fails when this app's id is not one of them.
const googleServices = './google-services.json';
const googleServicesFile =
  existsSync(googleServices) && readFileSync(googleServices, 'utf8').includes(`"${APP_ID}"`) ? googleServices : undefined;

// Local Windows builds only. The Ninja that Android ships (1.10.2) refuses paths over 260 characters, so
// this uses a second CMake with a newer Ninja in it. Once per computer, with LongPathsEnabled on in Windows:
// sdkmanager "cmake;3.31.4", then replace cmake/3.31.4/bin/ninja.exe in the Android SDK with Ninja 1.12.1.
const withLongPaths: ConfigPlugin = (config) =>
  withAppBuildGradle(config, (mod) => {
    mod.modResults.contents +=
      '\nandroid { externalNativeBuild { cmake { version "3.31.4" } } }\n';
    return mod;
  });

// The call library rings and vibrates once per call. This makes Android repeat it until the call is answered or over.
const withRepeatedRing: ConfigPlugin = (config) =>
  withDangerousMod(config, ['android', (mod) => {
    const file = './node_modules/expo-callkit-telecom/android/src/main/java/expo/modules/callkittelecom/managers/CallNotificationManager.kt';
    const before = 'postNotification(ctx, callId, displayName, "incoming call")';
    const repeat = 'notification.flags = notification.flags or android.app.Notification.FLAG_INSISTENT';
    const code = readFileSync(file, 'utf8');
    if (!code.includes(repeat)) {
      if (!code.includes(before)) throw new Error('expo-callkit-telecom changed: update withRepeatedRing in app.config.ts');
      writeFileSync(file, code.replace(before, `${repeat}\n        ${before}`));
    }
    return mod;
  }]);

const config: ExpoConfig = {
  name: RELEASE ? 'Chat' : 'Chat Dev',
  slug: 'chat',
  scheme: SCHEME,
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  // An update without a new APK only reaches apps with the same native code. GitHub works out a hash of that code
  // before it builds, and passes it in here.
  runtimeVersion: process.env.RUNTIME_VERSION || 'dev',
  updates: {
    enabled: RELEASE,
    url: `${process.env.EXPO_PUBLIC_CONVEX_URL?.replace('.convex.cloud', '.convex.site')}/updates/manifest`,
    checkAutomatically: 'ON_ERROR_RECOVERY', // src/lib/app-update.ts does the normal checks
  },
  ios: {
    bundleIdentifier: APP_ID,
    supportsTablet: true,
    infoPlist: { ITSAppUsesNonExemptEncryption: false },
  },
  android: {
    package: APP_ID,
    versionCode: Number(process.env.VERSION_CODE) || 1,
    // Lets the app open Android's installer for a new APK. Google Play does not allow that: remove it for a store build.
    permissions: ['android.permission.REQUEST_INSTALL_PACKAGES'],
    googleServicesFile,
    allowBackup: false, // keeps chats and the login out of cloud backups
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    // The call SDK asks for these, but nothing in this app uses them.
    blockedPermissions: [
      'android.permission.SYSTEM_ALERT_WINDOW',
      'android.permission.READ_EXTERNAL_STORAGE',
      'android.permission.WRITE_EXTERNAL_STORAGE',
      'android.permission.FOREGROUND_SERVICE_MEDIA_PROJECTION',
      'android.permission.CAPTURE_VIDEO_OUTPUT',
    ],
  },
  web: { favicon: './assets/favicon.png', output: 'single' },
  plugins: [
    // First, so its minimum versions win over the ones the call SDK sets.
    [
      'expo-build-properties',
      {
        android: { minSdkVersion: 26 },
        ios: { deploymentTarget: '16.4' },
      },
    ],
    'expo-router',
    'expo-sqlite',
    'expo-image',
    'expo-sharing',
    'expo-notifications',
    ['expo-audio', { microphonePermission: MICROPHONE }],
    ['expo-image-picker', { cameraPermission: CAMERA, microphonePermission: MICROPHONE, photosPermission: PHOTOS }],
    ['@cloudflare/realtimekit-react-native', { cameraPermission: CAMERA, microphonePermission: MICROPHONE, libraryPermission: PHOTOS }],
    '@cloudflare/react-native-webrtc',
    [
      'expo-callkit-telecom',
      {
        incomingCallTimeout: 45, outgoingCallTimeout: 45, cameraPermission: CAMERA, microphonePermission: MICROPHONE,
        sounds: ['./public/dialtone.mp3'], defaultDialtone: 'dialtone.mp3',
      },
    ],
  ],
  experiments: { typedRoutes: true },
};
const ready = withRepeatedRing(config);
export default process.platform === 'win32' ? withLongPaths(ready) : ready;
