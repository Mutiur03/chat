# Chat

Messaging with voice and video calls for Android, iOS and the browser.

- **App:** Expo / React Native (`src/`)
- **Login:** Firebase Authentication (email and password)
- **Backend:** Convex: database, live updates, files, server code (`convex/`)
- **Calls:** Cloudflare RealtimeKit for sound and picture, `expo-callkit-telecom` for ringing on phones
- **Notifications:** Firebase Cloud Messaging (Android), APNs (iOS)

Messages, files and calls are end-to-end encrypted: [how it works and what it does not cover](docs/encryption.md). Calls on iOS are refused until the encryption is built there.

## Set up

1. `npm install`, then copy `.env.example` to `.env.local`.
2. In Firebase, turn on Authentication > Email/Password. Put the API key and project id in `.env.local`.
3. `npm run backend` signs in to Convex, fills in the rest of `.env.local`, and uploads `convex/` on every save. The backend runs in Convex's cloud.
4. Set these on the Convex deployment (`npx convex env set NAME`, or the dashboard):

| Name | What |
| --- | --- |
| `FIREBASE_PROJECT_ID` | Same project id as in `.env.local` |
| `FCM_SERVICE_ACCOUNT` | Firebase service account JSON. Used for Android notifications and for deleting logins |
| `REALTIMEKIT_ACCOUNT_ID`, `REALTIMEKIT_APP_ID`, `REALTIMEKIT_API_TOKEN` | Cloudflare > Realtime > RealtimeKit. The token needs the Realtime Admin permission |
| `REALTIMEKIT_PRESET` | `group_call_participant` |
| `APNS_KEY`, `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_BUNDLE_ID`, `APNS_PRODUCTION` | iOS notifications. Needs a paid Apple Developer account. Not tried yet |

## Run

- **Browser:** `npm run web`. Chat and calls work while the page is open; notifications do not. To try a call on one computer, use a normal window and a private window on http://localhost:8081, with headphones.
- **Phone:** the app has native code, so it needs its own build and does not run in Expo Go. On GitHub, run the Android workflow by hand with "dev" ticked, download `chat-dev-android` and install the APK. It is called Chat Dev and sits next to the real app. Then run `npm start`, with the phone on the same Wi-Fi or on USB with `adb reverse tcp:8081 tcp:8081`. To get notifications in it, add `com.personal.chat.dev` as an Android app in Firebase and use the new `google-services.json`.

## Release

Every push to `master` reaches the installed Android apps. GitHub picks the way:

- **Only JavaScript changed:** it publishes an update. The app downloads it by itself and shows "Update ready".
- **Native code changed** (a new native package, `app.config.ts`, `modules/`): it builds an APK. The app shows "New version of Chat", downloads it and opens Android's installer.

New people install `chat.apk` from the [latest release](https://github.com/Mutiur03/chat/releases/latest). To undo an update, revert the commit and push. Push changes to `convex/` that the new app needs before the app itself, and keep them working for people who have not updated yet.

The builds read these repository secrets: `EXPO_PUBLIC_CONVEX_URL`, `EXPO_PUBLIC_FIREBASE_API_KEY`, `EXPO_PUBLIC_FIREBASE_PROJECT_ID`, `GOOGLE_SERVICES_JSON` (the whole file), `RELEASE_KEYSTORE_BASE64` and `RELEASE_KEYSTORE_PASSWORD`. Keep a copy of that signing key somewhere safe: without it, installed apps can never be updated again.

## Checks

```sh
npm run typecheck
npm run lint
npm run test:crypto    # encryption, needs no server
npm run test:backend   # uses the Convex dev deployment and removes its test accounts afterwards
```

## Go live

1. `npx convex deploy` creates the production backend. Set the same variables there with `--prod`.
2. Give the production app build the production `EXPO_PUBLIC_CONVEX_URL`.
3. Set your own `APP_ID` in `app.config.ts`, and remove `REQUEST_INSTALL_PACKAGES` there for Google Play. It is permanent after the first store upload.

Known limits are marked `ponytail:` in the code. Two to know about:

- Everyone who signs up can see every name and photo. That suits a private group, not a public launch.
- Messages from before encryption was added stay readable on the server.
