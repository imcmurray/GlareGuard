import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { estimateSourceLuminance as est } from '../src/detector.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

const MODES = ['simpleDim', 'darkInvert', 'nightRed', 'nightGreen', null];

function forward(raw, mode, t) {
  const b = 1 - 0.95 * t / 100;
  const a = t / 100;
  switch (mode) {
    case 'simpleDim': return t === 0 ? raw : raw * b;
    case 'darkInvert': return t === 0 ? raw : raw + (255 - 2 * raw) * a;
    case 'nightRed': return 0.299 * raw * b;
    case 'nightGreen': return 0.587 * raw * b;
    default: return raw;
  }
}

test('1. estimateSourceLuminance is a function export', () => {
  assert.equal(typeof est, 'function');
});

test('2. round trip across modes, intensities, raws', () => {
  for (const mode of MODES) {
    for (const t of [0, 10, 30, 70, 90, 100]) {
      for (const raw of [0, 20, 64, 128, 200, 255]) {
        const r = est(forward(raw, mode, t), mode, t);
        assert.notEqual(r, null, `${mode} t=${t} raw=${raw}`);
        assert.ok(Math.abs(r - raw) <= 2, `${mode} t=${t} raw=${raw} got ${r}`);
      }
    }
  }
});

test('3. intensity 50 round trips for non-invert modes', () => {
  for (const mode of ['simpleDim', 'nightRed', 'nightGreen']) {
    for (const raw of [0, 20, 64, 128, 200, 255]) {
      const r = est(forward(raw, mode, 50), mode, 50);
      assert.ok(Math.abs(r - raw) <= 2, `${mode} raw=${raw} got ${r}`);
    }
  }
});

test('4. darkInvert near 50% returns null', () => {
  for (const t of [48, 50, 52]) {
    for (const x of [0, 128, 255]) {
      assert.equal(est(x, 'darkInvert', t), null, `t=${t} x=${x}`);
    }
  }
});

test('5. identity cases', () => {
  for (const m of [0, 100, 255]) {
    assert.equal(est(m, null, 0), m);
    assert.equal(est(m, null, 80), m);
    assert.equal(est(m, 'simpleDim', 0), m);
    assert.equal(est(m, 'darkInvert', 0), m);
  }
});

test('5b. unknown / undefined mode is identity', () => {
  assert.equal(est(100, undefined, 50), 100);
  assert.equal(est(100, 'bogus', 50), 100);
});

test('6. night modes at intensity 0 are inverted', () => {
  assert.ok(Math.abs(est(29.9, 'nightRed', 0) - 100) <= 0.5);
  assert.ok(Math.abs(est(58.7, 'nightGreen', 0) - 100) <= 0.5);
});

test('7. clamping', () => {
  assert.equal(est(300, null, 0), 255);
  assert.equal(est(-5, null, 0), 0);
  assert.equal(est(200, 'simpleDim', 100), 255);
  assert.equal(est(255, 'darkInvert', 20), 255);
  assert.equal(est(0, 'darkInvert', 20), 0);
  assert.equal(est(100, 'nightRed', 100), 255);
});

test('8. intensity clamping', () => {
  for (const mode of MODES) {
    for (const m of [0, 30, 100, 200]) {
      assert.equal(est(m, mode, 150), est(m, mode, 100), `${mode} ${m} high`);
      assert.equal(est(m, mode, -10), est(m, mode, 0), `${mode} ${m} low`);
    }
  }
});

test('9. non-finite measured returns null', () => {
  assert.equal(est(NaN, 'simpleDim', 50), null);
  assert.equal(est(Infinity, 'simpleDim', 50), null);
  assert.equal(est(-Infinity, null, 0), null);
});

test('6b. non-finite intensity treated as 0', () => {
  assert.equal(est(100, 'simpleDim', NaN), 100);
  assert.equal(est(100, 'darkInvert', NaN), 100);
});

test('10. manifest icons', () => {
  const m = JSON.parse(read('public/manifest.json'));
  const find = (src) => m.icons.find((i) => i.src === src);
  const i192 = find('./icons/icon-192.png');
  const i512 = find('./icons/icon-512.png');
  const mask = find('./icons/icon-maskable-512.png');
  assert.ok(i192 && i192.sizes === '192x192' && i192.type === 'image/png' && i192.purpose === 'any');
  assert.ok(i512 && i512.sizes === '512x512' && i512.type === 'image/png' && i512.purpose === 'any');
  assert.ok(mask && mask.sizes === '512x512' && mask.type === 'image/png' && mask.purpose === 'maskable');
  for (const i of m.icons) {
    const p = (i.purpose || 'any').split(/\s+/);
    assert.ok(!(p.includes('any') && p.includes('maskable')), i.src);
    assert.ok(i.src.startsWith('./icons/'), i.src);
    assert.ok(fs.existsSync(path.join(root, 'public', i.src)), `missing ${i.src}`);
  }
});

test('11. index.html icon links', () => {
  const html = read('src/index.html');
  assert.match(html, /<link rel="apple-touch-icon" href="icons\/apple-touch-icon\.png">/);
  assert.match(html, /<link rel="icon" href="icons\/icon-192\.svg" type="image\/svg\+xml">/);
  assert.ok(fs.existsSync(path.join(root, 'public/icons/apple-touch-icon.png')));
});

test('12. README privacy copy', () => {
  const r = read('README.md');
  assert.ok(!/Zero cookies/i.test(r));
  assert.ok(!/nothing leaves your browser/i.test(r));
  assert.match(r, /cookies/i);
  assert.match(r, /privacy policy/i);
  assert.match(r, /locally|local/i);
  assert.match(r, /Enhanced Tracking Protection/i);
  assert.match(r, /hint/i);
});

test('13. detector no longer claims pre-filter capture', () => {
  const d = read('src/detector.js');
  assert.ok(!/before (any )?CSS filters? (are|is) composited/i.test(d));
  assert.ok(!/import\s.*processor/.test(d));
});

test('14. settings passes getAppliedFilter', () => {
  assert.match(read('src/ui/settings.js'), /getAppliedFilter:\s*getActiveFilter/);
});
