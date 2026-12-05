import test from 'node:test';
import assert from 'node:assert/strict';
import { autoStart, autoStep, autoTested, bitsOf, startAt, testFor, wantsTest } from './castQuality.ts';

/** Runs the rule over what the sender said, one piece every four seconds, and gives where it ended up. */
const run = (a, said, from = 0) => {
  let t = from;
  for (const s of said) {
    t += 4000;
    a = autoStep(a, s, t);
  }
  return [a, t];
};
const good = (q, n) => Array.from({ length: n }, () => ({ behind: 0, rate: 2.5 * bitsOf(q) }));

test('pieces piling up bring the quality down a step, once it has settled', () => {
  let a = autoStart('medium', 0);
  a = autoStep(a, { behind: 3 }, 4000);
  assert.equal(a.at, 'medium');
  a = autoStep(a, { behind: 4 }, 8000);
  assert.equal(a.at, 'sd');
  // What is waiting is still the old size: nothing more is done straight away.
  a = autoStep(a, { behind: 4 }, 12000);
  assert.equal(a.at, 'sd');
  a = autoStep(a, { behind: 4 }, 16000);
  assert.equal(a.at, 'low');
  a = autoStep(a, { behind: 8 }, 40000);
  assert.equal(a.at, 'lowest');
});

test('far behind goes straight to the lightest, and a stalled piece does not wait to settle', () => {
  assert.equal(autoStep(autoStart('high', 0), { behind: 6 }, 9000).at, 'lowest');
  assert.equal(autoStep(autoStart('high', 0), { behind: 0, stalled: true }, 1000).at, 'medium');
});

test('a connection with room to spare goes up in one change, to what it can carry, and no further than Auto goes', () => {
  let [a, t] = run(autoStart('low', 0), good('medium', 4));
  assert.equal(a.at, 'low', 'not before it has been steady a while');
  [a, t] = run(a, good('medium', 1), t);
  assert.equal(a.at, 'medium', 'straight there, not by way of 480p');
  [a] = run(a, good('medium', 12), t);
  assert.equal(a.at, 'medium', 'fast enough for Medium is not fast enough for High');
  [a] = run(autoStart('low', 0), good('high', 5));
  assert.equal(a.at, 'medium', 'room for High is still Medium: Auto stops at 720p, since a fast connection says nothing of the device');
  [a] = run(autoStart('lowest', 0), good('sd', 5));
  assert.equal(a.at, 'sd', 'only as far as the pieces have been going fast enough for');
});

test('one slow piece, or anything waiting, starts the count again', () => {
  let [a, t] = run(autoStart('sd', 0), [...good('medium', 4), { behind: 0, rate: bitsOf('sd') }, ...good('medium', 3)]);
  assert.equal(a.at, 'sd');
  [a, t] = run(a, [{ behind: 2 }, ...good('medium', 3)], t);
  assert.equal(a.at, 'sd');
  [a] = run(a, good('medium', 1), t);
  assert.equal(a.at, 'medium');
});

test('a step up that has to be undone is left alone for a while, longer each time', () => {
  let [a, t] = run(autoStart('sd', 0), good('medium', 5));
  assert.equal(a.at, 'medium');
  [a, t] = run(a, [{ behind: 3 }, { behind: 3 }], t);
  assert.equal(a.at, 'sd');
  [a, t] = run(a, good('medium', 20), t);
  assert.equal(a.at, 'sd', 'still left alone 80 seconds on');
  [a, t] = run(a, good('medium', 12), t);
  assert.equal(a.at, 'medium', 'tried again after two minutes');
  [a, t] = run(a, [{ behind: 3 }, { behind: 3 }], t);
  assert.equal(a.at, 'sd');
  [a] = run(a, good('medium', 45), t);
  assert.equal(a.at, 'sd', 'four minutes this time');
});

test('a device that cannot keep up with its camera is given a lighter picture, and the one it failed at is left alone', () => {
  const fast = bitsOf('high') * 3;
  // Chosen by hand before Auto was turned on: 1080p, on a connection with room to spare, from a device making half the pictures.
  let a = autoStart('high', 0);
  a = autoStep(a, { behind: 0, rate: fast, made: 14, given: 30 }, 9000);
  assert.equal(a.at, 'high', 'one slow piece can be anything');
  a = autoStep(a, { behind: 0, rate: fast, made: 14, given: 30 }, 13000);
  assert.equal(a.at, 'medium', 'two in a row is the device');
  assert.ok(a.barred.high > 13000, 'and High is not tried again soon');
  // Keeping up now, it stays where it is.
  for (let t = 17000; t < 80000; t += 4000) a = autoStep(a, { behind: 0, rate: fast, made: 29, given: 30 }, t);
  assert.equal(a.at, 'medium');
});

test('a slow camera, or nothing counted, is no sign of a struggling device', () => {
  let a = autoStart('medium', 0);
  // A dark gym: the camera itself gives few pictures, and the recorder makes all of them.
  for (let t = 9000; t < 40000; t += 4000) a = autoStep(a, { behind: 0, rate: bitsOf('medium') * 3, made: 9, given: 10 }, t);
  assert.equal(a.at, 'medium');
  for (let t = 40000; t < 60000; t += 4000) a = autoStep(a, { behind: 0, rate: bitsOf('medium') * 3 }, t);
  assert.equal(a.at, 'medium');
  // A good piece between two slow ones starts the count again.
  a = autoStep(a, { behind: 0, rate: 1, made: 10, given: 30 }, 61000);
  a = autoStep(a, { behind: 0, rate: 1, made: 30, given: 30 }, 65000);
  a = autoStep(a, { behind: 0, rate: 1, made: 10, given: 30 }, 69000);
  assert.equal(a.at, 'medium');
});

// ---- Tests of the connection ----
const MB = 1_000_000;
/** Small pieces on a fast connection: each gone in half a second, which says little about how fast the connection is. */
const small = (n) => Array.from({ length: n }, () => ({ behind: 0, rate: 1.2 * MB, ahead: 8 }));

test('a broadcast begins at what the connection carries with room to spare', () => {
  assert.equal(startAt(0), 'low', 'not measured: as before');
  assert.equal(startAt(50 * MB), 'medium', 'no sharper than Auto goes');
  assert.equal(startAt(3.8 * MB), 'medium');
  assert.equal(startAt(3 * MB), 'sd');
  assert.equal(startAt(1.6 * MB), 'low');
  assert.equal(startAt(1.2 * MB), 'low');
  assert.equal(startAt(1 * MB), 'lowest');
});

test('a fast connection sending small pieces is tested, and goes up after two good tests and not one', () => {
  let [a, t] = run(autoStart('low', 0), small(4));
  assert.equal(wantsTest(a, t), false, 'not before it has been steady a while');
  [a, t] = run(a, small(1), t);
  assert.equal(a.at, 'low', 'the pieces alone never show the room');
  assert.equal(wantsTest(a, t), true);
  a = autoTested(a, 40 * MB, t);
  assert.equal(a.at, 'low', 'one good test may be a good moment');
  assert.equal(wantsTest(a, t + 60_000), false, 'the next is two minutes on');
  [a, t] = run(a, small(30), t);
  assert.equal(wantsTest(a, t), true);
  a = autoTested(a, 30 * MB, t);
  assert.equal(a.at, 'medium', 'straight to 720p');
  [a, t] = run(a, small(40), t);
  assert.equal(wantsTest(a, t), false, 'nothing sharper for Auto to look for');
});

test('the sharper picture is as far as the worse of the two tests allows', () => {
  let a = autoTested(autoStart('low', 0), 40 * MB, 30_000);
  a = autoTested(a, 2.5 * MB, 150_000);
  assert.equal(a.at, 'sd');
  // A poor test between two good ones starts the pair again.
  a = autoTested(autoStart('low', 0), 40 * MB, 30_000);
  a = autoTested(a, 1 * MB, 150_000);
  assert.equal(a.at, 'low');
  a = autoTested(a, 40 * MB, 400_000);
  assert.equal(a.at, 'low');
  a = autoTested(a, 40 * MB, 520_000);
  assert.equal(a.at, 'medium');
});

test('no test is made when pieces are slow to go, and tests that find no room are made less often', () => {
  // Pieces taking three seconds of their four: no gap to test in, and no room to go up anyway.
  const slowish = Array.from({ length: 40 }, () => ({ behind: 0, rate: 1 * MB, ahead: 1.4 }));
  let [a, t] = run(autoStart('low', 0), slowish);
  assert.equal(wantsTest(a, t), false);
  [a, t] = run(autoStart('low', 0), small(6));
  a = autoTested(a, 1.8 * MB, t);
  assert.equal(wantsTest(a, t + 3 * 60_000), false, 'four minutes after a test that found no room');
  assert.equal(wantsTest(run(a, small(70), t)[0], t + 280_000), true);
  // A test that could not be measured is no test.
  a = autoTested(autoTested(autoStart('low', 0), 40 * MB, 30_000), 0, 150_000);
  assert.equal(a.tests.length, 0);
});

test('the speed found as the broadcast began is the first of the two tests', () => {
  let [a, t] = run(autoStart('sd', 0, 3 * MB), small(31));
  assert.equal(wantsTest(a, t), true, 'two minutes after the first');
  a = autoTested(a, 20 * MB, t);
  assert.equal(a.at, 'sd', 'the first found room for 480p only');
  [a, t] = run(a, small(30), t);
  a = autoTested(a, 20 * MB, t);
  assert.equal(a.at, 'medium');
});

test('a connection that fills goes straight down to what it is seen to carry', () => {
  // 720p on a connection that has dropped to 1 megabit: each piece takes seven seconds, and they pile up.
  let a = autoStart('medium', 0);
  a = autoStep(a, { behind: 1, rate: 1 * MB, ahead: 0.55 }, 20_000);
  assert.equal(a.at, 'medium');
  a = autoStep(a, { behind: 3 }, 24_000);
  assert.equal(a.at, 'lowest', 'not by way of 480p and Low, a break in the video each');
  // The same on 1.6 megabits: Low holds.
  a = autoStep(autoStart('medium', 0), { behind: 1, rate: 1.6 * MB, ahead: 0.9 }, 20_000);
  a = autoStep(a, { behind: 3 }, 24_000);
  assert.equal(a.at, 'low');
});

test('pieces taking most of their length bring the quality down before anything piles up', () => {
  let a = autoStart('sd', 0);
  a = autoStep(a, { behind: 0, rate: 1.4 * MB, ahead: 1.2 }, 12_000);
  assert.equal(a.at, 'sd', 'one slow piece can be anything');
  a = autoStep(a, { behind: 1 }, 14_000);
  a = autoStep(a, { behind: 0, rate: 1.4 * MB, ahead: 1.2 }, 16_000);
  assert.equal(a.at, 'low');
  // Slow to go, on a connection seen to carry the quality with room to spare: a slow answer, not a full connection.
  a = autoStart('sd', 0);
  for (let t = 12_000; t < 60_000; t += 4000) a = autoStep(a, { behind: 0, rate: 2 * MB, ahead: 1.2 }, t);
  assert.equal(a.at, 'sd');
});

test('a dip and a recovery: down at once, and back up after two tests', () => {
  let [a, t] = run(autoStart('medium', 0, 20 * MB), small(20));
  a = autoStep(a, { behind: 1, rate: 0.9 * MB, ahead: 0.5 }, (t += 8000));
  a = autoStep(a, { behind: 3 }, (t += 4000));
  assert.equal(a.at, 'lowest');
  assert.equal(a.tests.length, 0, 'what was found before the dip no longer counts');
  [a, t] = run(a, small(8), t);
  assert.equal(wantsTest(a, t), true);
  a = autoTested(a, 20 * MB, t);
  [a, t] = run(a, small(30), t);
  a = autoTested(a, 20 * MB, t);
  assert.equal(a.at, 'medium');
});

test('a device that cannot keep up is noticed though nothing is counted between its pieces', () => {
  let a = autoStart('medium', 0);
  a = autoStep(a, { behind: 0, rate: 9 * MB, ahead: 8, made: 14, given: 30 }, 9000);
  a = autoStep(a, { behind: 1 }, 12_000);
  a = autoStep(a, { behind: 0, rate: 9 * MB, ahead: 8, made: 14, given: 30 }, 13_000);
  assert.equal(a.at, 'sd');
});

test('a test is over before the next piece is ready', () => {
  assert.equal(testFor(8, 4000), 2000);
  assert.equal(testFor(2, 4000), 1600);
  assert.equal(testFor(1, 4000), 800);
});
