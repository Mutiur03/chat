// Two phones in one room can feed each other: my speaker goes into the other phone, comes back and gets louder each time.
// The other phone's echo removal does not know that sound, and my microphone is mostly silent meanwhile.
// What gives it away is the incoming sound: it stays loud, while speech has pauses.

// From the levels of two calls on one phone. These are the knobs to turn.
const LOUD = 0.25; // 1 is the loudest possible
const FOR_MS = 3000;
export const CHECK_MS = 250; // short enough to notice the pauses in speech
export const LOWERED = 0.15; // volume of the speaker meanwhile

/** Takes the loudness of the incoming sound since the last time, 0 to 1. Tells whether it has been loud without a pause. */
export function feedbackDetector() {
  let since: number | null = null;
  return (level: number, now: number) => {
    if (level < LOUD) since = null;
    else since ??= now;
    return since !== null && now - since >= FOR_MS;
  };
}
