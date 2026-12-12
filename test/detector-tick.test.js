// Behaviour #7-9: initDetector's tick, driven frame by frame with fake capture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowser, flush } from './fixtures/fake-dom.js';
import { initDetector, recommendIntensity } from '../src/detector.js';

const b = (t) => 1 - 0.95 * t / 100;
const K = { simpleDim: 1, nightRed: 0.299, nightGreen: 0.587 };

/** A detector over a constant source, with its own filter fed back into the capture. */
async function startDetector({ source, threshold, mode }) {
  const env = installBrowser();
  const sim = { mode, applied: 0, recs: [], frame: 0 };
  const detector = initDetector({
    threshold,
    getMode: () => sim.mode,
    getAppliedFilter: () => ({ mode: sim.mode, intensity: sim.applied }),
    onFilterRecommend(rec) {
      sim.recs.push({ rec, frame: sim.frame, userMode: sim.mode });
      sim.applied = rec ? rec.intensity : 0;
    },
    onError(err) { throw err; },
    onStatusChange() {},
  });
  const measure = () => {
    sim.frame++;
    env.luma = K[sim.mode || 'simpleDim'] * source * b(sim.applied);
  };
  measure();
  await detector.start();
  await flush();
  return { detector, sim, run: (n) => env.runFrames(n, measure) };
}

test('tick recommends only the user mode and converges on recommendIntensity', async () => {
  for (const mode of ['simpleDim', 'nightRed', 'nightGreen']) {
    const { detector, sim, run } = await startDetector({ source: 250, threshold: 30, mode });
    run(600);
    detector.destroy();
    assert.ok(sim.recs.length > 0, mode);
    for (const { rec } of sim.recs) if (rec) assert.equal(rec.mode, mode);
    const want = recommendIntensity(250, 30, mode);
    assert.ok(Math.abs(sim.applied - want) <= 5, `${mode}: ${sim.applied} vs ${want}`);
  }
});

test('tick follows a mode change, without zeroing the filter-change cooldown', async () => {
  const { detector, sim, run } = await startDetector({ source: 230, threshold: 30, mode: 'nightRed' });
  run(600);
  const before = sim.recs.length;
  const changedAt = sim.frame;
  sim.mode = 'simpleDim';
  run(600);
  detector.destroy();
  const after = sim.recs.slice(before);
  assert.ok(after.length > 0, 'no recommendation after mode change');
  assert.ok(after[0].frame - changedAt > 6, `emitted after ${after[0].frame - changedAt} frames`);
  for (const { rec } of after) assert.equal(rec?.mode, 'simpleDim');
  assert.ok(Math.abs(sim.applied - recommendIntensity(230, 30, 'simpleDim')) <= 5, `${sim.applied}`);
});

test('tick emits null for a dark source and re-emits it when the mode changes', async () => {
  const { detector, sim, run } = await startDetector({ source: 20, threshold: 105, mode: 'nightRed' });
  run(100);
  assert.deepEqual(sim.recs.map((r) => r.rec), [null]);
  sim.mode = 'nightGreen';
  run(100);
  detector.destroy();
  assert.deepEqual(sim.recs.map((r) => r.rec), [null, null]);
});

test('tick treats an empty mode as simpleDim', async () => {
  const { detector, sim, run } = await startDetector({ source: 230, threshold: 30, mode: '' });
  run(50);
  detector.destroy();
  assert.equal(sim.recs.find((r) => r.rec)?.rec.mode, 'simpleDim');
});

test('stop resets the last mode, so a restart emits again', async () => {
  const { detector, sim, run } = await startDetector({ source: 20, threshold: 105, mode: 'nightRed' });
  run(50);
  detector.stop();
  await detector.start();
  await flush();
  run(50);
  detector.destroy();
  assert.equal(sim.recs.length, 2);
});
