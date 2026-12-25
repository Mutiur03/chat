// When incoming sound counts as two phones feeding each other: node --test tests/feedback.test.mjs
import assert from "node:assert/strict";
import { test } from "node:test";
import { feedbackDetector } from "../src/lib/feedback.ts";

/** Milliseconds until it is noticed, or null. Levels in decibels, one every `step` ms. */
const noticed = (levels, step) => {
  const feedback = feedbackDetector();
  const at = levels.findIndex((db, i) => feedback(10 ** (db / 20), i * step));
  return at < 0 ? null : at * step;
};
// What a phone really played, each second. Side by side with the other phone:
const sideBySide = [-27.1, -10.5, -8.4, -11.3, -9.7, -12.6, -7.8, -5.1, -4.9, -6.1, -6.9, -8.2, -21.9, -10.8, -9.6, -10.9, -6.1, -4.7, -5.1, -5.5, -5.6, -5.7, -5.8, -6.1, -6.1, -6.5];
// An ordinary call:
const ordinary = [-24.5, -20.9, -20.2, -24.8, -28.8, -36.7, -16.4, -18.9, -14.4, -35.5, -14.1, -13.2, -25.4, -24, -36.7, -9, -34, -12.3, -14.6, -10.8, -34.2, -15.4, -9.4, -25.3, -16.2, -22.5, -27.3, -10.9, -19.9, -19.8, -12.2, -14.7, -30.7, -25.5, -30.7, -16.3, -20.1, -13.6, -17.7, -16.2, -11.1, -11.2, -17, -23.2, -28.5, -31.1, -29.4, -26.8, -17.1, -21.3];

test("notices phones side by side within seconds", () => {
  const at = noticed(sideBySide, 1000);
  assert.ok(at !== null && at <= 11000, `noticed at ${at}`);
});
test("leaves an ordinary call alone", () => assert.equal(noticed(ordinary, 1000), null));
test("loud speech with short pauses is not feedback", () => {
  assert.equal(noticed(Array.from({ length: 240 }, (_, i) => (i % 9 === 8 ? -30 : -3)), 250), null);
});
test("needs three seconds without a pause", () => {
  assert.equal(noticed(Array(12).fill(-5), 250), null);
  assert.equal(noticed(Array(13).fill(-5), 250), 3000);
});
