# End-to-end encryption

Messages, files, voice messages and calls can only be opened by the people in a chat. Convex and Cloudflare store and pass on data they cannot read.

## Keys

| Key | What it is | Where it is |
| --- | --- | --- |
| Account key | 20 random bytes made on the first device. One key pair for locking (X25519) and one for signing (Ed25519) are derived from it | On the person's devices only. The public half is on the server |
| Recovery code | The account key as 32 letters and digits | Wherever the person keeps it. A new device needs it, and so does signing in again |
| Chat key | 32 random bytes per chat and epoch | On the server, locked separately for each member |
| File key | Random, one per file | Inside the encrypted message |
| Call key | Derived from the chat key, the call and the sender | Nowhere; each device works it out |

A new **epoch** starts whenever someone joins, leaves, or gets a new account key. Whoever sends next makes the new chat key, locks it for exactly the members at that moment, and signs the list. The server refuses messages and calls that use an older epoch (`STALE_KEY`), and the app then makes a new key and tries again. So someone who was removed cannot read what comes after, and someone new cannot read what came before.

## What is encrypted, and how

- **Messages:** signed by the sender, filled up to a multiple of 64 bytes, then XChaCha20-Poly1305. The chat, epoch, message id and sender are part of what is checked, so a message cannot be moved, repeated or given to someone else.
- **Files:** AES-256-GCM in pieces of 1 MiB. Order and end are checked, so a file cannot be shortened or rearranged.
- **Calls:** each frame of sound and picture with AES-128-GCM. A frame without a key, or that fails the check, is dropped. Browsers use `public/call-worker.js`, Android uses `modules/call-crypto` (WebRTC's `FrameCryptor`); both speak the same format. iOS is not built yet, and the app refuses calls there instead of making open ones.

## Is it really them?

Each device remembers the public key of everyone it writes to. If a key changes, the chat says "security code changed". To rule out that the server handed out a false key from the start, two people compare the numbers under **Security code** in the chat details.

Each device also remembers who belongs in a chat. In a chat for two, a key for anyone else is refused and nothing is sent. In a group, everyone sees a notice when a new person can read along. Messages that are not encrypted, or were signed with another key than the person has now, are labelled.

If you compared someone's code and it changes later, the app stops sending to them until you have looked at it.

## What the server still sees

- Names, email addresses, profile photos, group names and who is in which chat
- Who writes to or calls whom, when, how much, and whether it was read
- File sizes, and the reason given in a report
- Messages from before encryption was added

Notifications say only "New message".

## Known limits

- **Losing every device and the recovery code means losing the messages.** The person can start over with a new key; nobody can bring the old messages back.
- One account key opens everything that was sent to its owner. There is no forward secrecy as in Signal: someone who gets hold of an unlocked device or the code can read old messages too.
- The server cannot read or change messages, but it can hold them back, delete them, or show them with another time or in another order.
- Keys are in the app's private storage, not in the phone's hardware key store.
- In a browser, whoever hosts the page could change the code. The phone app does not have this weakness.
- Someone removed from a group during a call can listen until that call ends or they leave it. Someone added during a call can only be in the next one.
- The code has not been audited by outside experts. The ciphers come from the audited `@noble` libraries, `expo-crypto` and WebRTC.

## Where things are

`src/lib/crypto.ts` holds all the message cryptography, with no storage or network. `src/lib/keys.ts` stores and fetches keys, `src/lib/sealed-files.ts` handles files, `src/lib/call-crypto.ts` handles calls, and `convex/keys.ts` is the server side. Check with `npm run test:crypto` and `npm run test:backend`.
