import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepSample, createSampleState } from '../src/detector.js';

const dim = (intensity) => ({ mode: 'simpleDim', intensity });
const b = (t) => 1 - 0.95 * t / 100; // simpleDim brightness factor
const near = (a, e, tol = 0.5) => assert.ok(Math.abs(a - e) <= tol, `${a} not within ${tol} of ${e}`);

/** Run frames until a sample lands; returns { state, cooldownFrames }. */
function untilSample(state, applied, measure) {
  let frames = 0;
  for (;;) {
    const r = stepSample(state, applied, measure);
    state = r.state;
    if (r.result !== 'cooldown') return { state, result: r.result, cooldownFrames: frames };
    frames++;
    assert.ok(frames < 100, 'cooldown never ended');
  }
}

test('step: first sample seeds the EMA with the compensated luminance', () => {
  const { state, result } = stepSample(createSampleState(), dim(50), () => 100 * b(50));
  assert.equal(result, 'sample');
  near(state.smoothLuminance, 100);
  assert.deepEqual(state.lastSeenFilter, dim(50));
});

test('step: null applied filter is treated as no filter', () => {
  const { state } = stepSample(createSampleState(), null, () => 77);
  near(state.smoothLuminance, 77);
});

test('step: input state is not mutated', () => {
  const s0 = Object.freeze({ smoothLuminance: 100, cooldown: 0, lastSeenFilter: Object.freeze(dim(0)) });
  const { state } = stepSample(s0, dim(0), () => 120);
  assert.notEqual(state, s0);
  assert.equal(s0.smoothLuminance, 100);
});

test('step: cooldown frames skip measuring and count down', () => {
  let calls = 0;
  const r = stepSample({ ...createSampleState(), cooldown: 2 }, dim(0), () => { calls++; return 50; });
  assert.equal(r.result, 'cooldown');
  assert.equal(r.state.cooldown, 1);
  assert.equal(calls, 0);
});

test('step: a mode change starts a 6-frame cooldown before the next sample', () => {
  const seeded = stepSample(createSampleState(), dim(30), () => 100).state;
  const { result, cooldownFrames } = untilSample(seeded, { mode: 'nightRed', intensity: 30 }, () => 20);
  assert.equal(cooldownFrames, 6);
  assert.equal(result, 'sample');
});

test('step: intensity jitter of <= 3 points does not trigger a cooldown; > 3 does', () => {
  const seeded = stepSample(createSampleState(), dim(40), () => 100).state;
  assert.equal(untilSample(seeded, dim(43), () => 100).cooldownFrames, 0);
  assert.equal(untilSample(seeded, dim(44), () => 100).cooldownFrames, 6);
});

test('step: no usable frame -> no-sample, EMA unchanged, filter still tracked', () => {
  const s0 = { smoothLuminance: 90, cooldown: 0, lastSeenFilter: dim(10) };
  const { state, result } = stepSample(s0, dim(12), () => null);
  assert.equal(result, 'no-sample');
  assert.equal(state.smoothLuminance, 90);
  assert.deepEqual(state.lastSeenFilter, dim(12));
});

test('step: non-invertible sample (darkInvert at 50%) -> skip, EMA unchanged', () => {
  const s0 = { smoothLuminance: 90, cooldown: 0, lastSeenFilter: { mode: 'darkInvert', intensity: 50 } };
  const { state, result } = stepSample(s0, { mode: 'darkInvert', intensity: 50 }, () => 128);
  assert.equal(result, 'skip');
  assert.equal(state.smoothLuminance, 90);
});

test('step: outlier samples are clamped to +/-40 of the EMA before smoothing', () => {
  const s0 = { smoothLuminance: 100, cooldown: 0, lastSeenFilter: dim(0) };
  near(stepSample(s0, dim(0), () => 255).state.smoothLuminance, 0.15 * 140 + 0.85 * 100); // attack
  near(stepSample(s0, dim(0), () => 0).state.smoothLuminance, 0.05 * 60 + 0.95 * 100);    // decay
});

test('step: asymmetric EMA (fast attack, slow decay)', () => {
  const s0 = { smoothLuminance: 100, cooldown: 0, lastSeenFilter: dim(0) };
  near(stepSample(s0, dim(0), () => 120).state.smoothLuminance, 103);
  near(stepSample(s0, dim(0), () => 80).state.smoothLuminance, 99);
});

test('step: closed loop - changing our own dimming does not move the estimate (no feedback loop)', () => {
  // Constant bright source; the applied dim ramps 0 -> 90 and back, and the
  // capture sees the dimmed pixels. The estimate must stay on the source.
  const SOURCE = 200;
  let state = createSampleState();
  const ramp = [...Array(46).keys()].map(i => i * 2).concat([...Array(46).keys()].map(i => 90 - i * 2));
  for (const t of ramp) {
    for (let f = 0; f < 10; f++) {
      state = stepSample(state, dim(t), () => SOURCE * b(t)).state;
    }
    near(state.smoothLuminance, SOURCE, 1);
  }
});
