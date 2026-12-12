import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { recommendIntensity, stepSample, createSampleState } from '../src/detector.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const K = { simpleDim: 1, nightRed: 0.299, nightGreen: 0.587 };
const b = (t) => 1 - 0.95 * t / 100;
const forward = (L, mode, t) =>
  mode === 'darkInvert' ? L + (255 - 2 * L) * (t / 100) : K[mode] * L * b(t);

const isIntensity = (v) => Number.isInteger(v) && v >= 0 && v <= 100;

test('R1. integer in [0,100] for every mode over the grid', () => {
  assert.equal(typeof recommendIntensity, 'function');
  for (const mode of ['simpleDim', 'nightRed', 'nightGreen', 'darkInvert', null, undefined, 'bogus']) {
    for (const L of [0, 50, 128, 200, 255]) {
      for (const target of [0, 10, 30, 60, 105, 200, 255]) {
        const r = recommendIntensity(L, target, mode);
        assert.ok(isIntensity(r), `${mode} L=${L} target=${target} got ${r}`);
      }
    }
  }
});

test('R2. reachable targets are matched within 2 luma', () => {
  let checked = 0;
  for (const mode of ['simpleDim', 'nightRed', 'nightGreen', 'darkInvert']) {
    for (let L = 0; L <= 255; L++) {
      for (let target = 0; target <= 255; target++) {
        const reachable = mode === 'darkInvert'
          ? L > 127.5 && target >= 255 - L && target < L
          : K[mode] * L * 0.05 <= target && target < K[mode] * L;
        if (!reachable) continue;
        const r = recommendIntensity(L, target, mode);
        const err = Math.abs(forward(L, mode, r) - target);
        assert.ok(isIntensity(r) && err <= 2, `${mode} L=${L} target=${target} t=${r} err=${err}`);
        checked++;
      }
    }
  }
  assert.ok(checked > 1000);
});

test('R3. unreachable targets clamp to 100', () => {
  assert.equal(recommendIntensity(255, 1, 'simpleDim'), 100);
  assert.equal(recommendIntensity(255, 1, 'nightRed'), 100);
  assert.equal(recommendIntensity(255, 1, 'nightGreen'), 100);
  assert.equal(recommendIntensity(220, 10, 'darkInvert'), 100);
});

test('R4. already-dark sources return 0', () => {
  assert.equal(recommendIntensity(100, 105, 'simpleDim'), 0);
  assert.equal(recommendIntensity(230, 105, 'nightRed'), 0);
  assert.equal(recommendIntensity(150, 105, 'nightGreen'), 0);
});

test('R5. darkInvert returns 0 for dark sources or target >= L', () => {
  assert.equal(recommendIntensity(127.5, 10, 'darkInvert'), 0);
  assert.equal(recommendIntensity(100, 10, 'darkInvert'), 0);
  assert.equal(recommendIntensity(200, 200, 'darkInvert'), 0);
  assert.equal(recommendIntensity(200, 230, 'darkInvert'), 0);
});

test('R6. unknown and null modes behave like simpleDim', () => {
  const expected = recommendIntensity(200, 50, 'simpleDim');
  for (const mode of [null, undefined, 'bogus']) {
    assert.equal(recommendIntensity(200, 50, mode), expected, String(mode));
  }
});

test('R7. nightRed needs less intensity than simpleDim for the same target', () => {
  const red = recommendIntensity(230, 30, 'nightRed');
  const dim = recommendIntensity(230, 30, 'simpleDim');
  assert.ok(red < dim, `${red} !< ${dim}`);
  assert.ok(Math.abs(red - 59) <= 1, `red ${red}`);
  assert.ok(Math.abs(dim - 91) <= 1, `dim ${dim}`);
});

test('R8. non-finite inputs return 0', () => {
  for (const mode of ['simpleDim', 'nightRed', 'nightGreen', 'darkInvert']) {
    for (const bad of [NaN, Infinity, -Infinity, undefined]) {
      assert.equal(recommendIntensity(bad, 30, mode), 0, `${mode} L=${bad}`);
      assert.equal(recommendIntensity(200, bad, mode), 0, `${mode} target=${bad}`);
    }
  }
});

test('R9. closed loop: nightRed auto-detect converges on the target and settles', () => {
  const S = 230;
  const target = 30;
  const mode = 'nightRed';
  let state = createSampleState();
  let cur = 0;
  let prev = null;
  const history = [];
  for (let frame = 0; frame < 600; frame++) {
    const out = stepSample(state, { mode, intensity: cur }, () => 0.299 * S * b(cur));
    state = out.state;
    if (out.result === 'sample') {
      const t = recommendIntensity(state.smoothLuminance, target, mode);
      let rec = t > 0 ? { mode, intensity: t } : null;
      const changed = (prev === null) !== (rec === null) || (prev && rec && prev.mode !== rec.mode);
      const moved = prev && rec && Math.abs(prev.intensity - rec.intensity) > 5;
      if (changed || moved) {
        if (prev && rec && prev.mode === rec.mode) {
          const d = Math.max(-3, Math.min(3, rec.intensity - prev.intensity));
          rec = { mode, intensity: prev.intensity + d };
        }
        prev = rec;
        cur = rec ? rec.intensity : 0;
      }
    }
    history.push(cur);
  }
  const luma = 0.299 * S * b(cur);
  assert.ok(Math.abs(luma - target) <= 4, `final luma ${luma} at t=${cur}`);
  const tail = history.slice(-100);
  assert.ok(Math.max(...tail) - Math.min(...tail) <= 3, `tail spread ${Math.min(...tail)}..${Math.max(...tail)}`);
});

test('R10. detector does not import processor.js', () => {
  const d = read('src/detector.js');
  assert.ok(!/import\b[^;]*processor/.test(d));
  assert.ok(!/import\(\s*['"][^'"]*processor/.test(d));
});

test('R11. settings passes getMode; mode-switching recommendation is gone', () => {
  const s = read('src/ui/settings.js');
  assert.ok(s.includes('getAppliedFilter: getActiveFilter,'));
  assert.match(s, /getMode:\s*\(\)\s*=>\s*settings\.mode/);
  const d = read('src/detector.js');
  assert.ok(!/computeRecommendation/.test(d));
  assert.ok(!/mode:\s*['"]darkInvert['"]/.test(d), 'detector still recommends darkInvert');
});
