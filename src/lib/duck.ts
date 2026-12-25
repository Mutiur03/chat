// Two phones in one room hear each other: my voice goes into the other phone and comes back out of my speaker.
// The phone's echo removal cannot know that sound, so the speaker is turned down while someone talks next to it.

// Found by reasoning, not by measuring many phones. These are the knobs to turn.
const QUIET = 0.06; // nothing softer than this counts as talking; 1 is the loudest a microphone can get
const ABOVE_NOISE = 4; // times louder than the room
const FRAMES = 3; // of 10 ms, so a click does not count
const HOLD_MS = 500; // the voice comes back later than it was said
export const DUCKED = 0.15; // volume of the speaker meanwhile

/** Takes the loudness of each 10 ms of microphone sound, 0 to 1. Tells whether someone is talking next to the phone. */
export function talkDetector() {
  let room = 0.015;
  let loud = 0;
  let until = 0;
  return (level: number, now: number) => {
    room = level < room ? Math.max(level, 0.005) : room * 1.002; // drops at once, rises within seconds
    loud = level > Math.max(QUIET, room * ABOVE_NOISE) ? loud + 1 : 0;
    if (loud >= FRAMES) until = now + HOLD_MS;
    return now < until;
  };
}

/** The microphone sound as the call library reports it: the two bytes of each sample, each as -1 to 1, low one first. */
export function loudness(bytes: ArrayLike<number>) {
  let peak = 0;
  for (let i = 1; i < bytes.length; i += 8) peak = Math.max(peak, Math.abs(bytes[i]));
  return peak;
}
