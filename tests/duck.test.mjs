// When the speaker is turned down in a call: node --test tests/duck.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { loudness, talkDetector } from "../src/lib/duck.ts";

/** Plays [level, milliseconds] pairs and returns the share of each one during which the speaker is down. */
const play = (...parts) => {
  const talking = talkDetector();
  let now = 0;
  return parts.map(([level, ms]) => {
    let down = 0;
    for (let t = 0; t < ms; t += 10) down += talking(typeof level === "function" ? level(t) : level, (now += 10)) ? 1 : 0;
    return down / (ms / 10);
  });
};
const speech = (t) => (t % 300 < 200 ? 0.3 : 0.01); // syllables with gaps

test("a voice nearby turns the speaker down, and it comes back", () => {
  const [before, during, after, later] = play([0.01, 1000], [speech, 20000], [0.01, 500], [0.01, 1000]);
  assert.equal(before, 0);
  assert.ok(during > 0.99);
  assert.ok(after > 0.5);
  assert.equal(later, 0);
});
test("echo that is left, clicks and quiet rooms do nothing", () => {
  assert.deepEqual(play([0.04, 5000], [0.9, 20], [0.01, 1000]), [0, 0, 0]);
});
test("steady noise stops counting, a voice above it still does", () => {
  const [, fan, voice] = play([0.12, 10000], [0.12, 5000], [(t) => (t % 300 < 200 ? 0.7 : 0.12), 5000]);
  assert.equal(fan, 0);
  assert.ok(voice > 0.95);
});
test("loudness reads the high byte of each sample", () => {
  assert.equal(loudness([0.99, 0, -0.9, 0.5]), 0);
  assert.equal(loudness([0.99, -0.5]), 0.5);
});
