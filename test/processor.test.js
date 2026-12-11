import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getModeConfig } from '../src/processor.js';

const MODES = ['simpleDim', 'darkInvert', 'nightRed', 'nightGreen'];

test('intensity 0 is a no-op for simpleDim and darkInvert', () => {
  for (const m of ['simpleDim', 'darkInvert']) {
    const c = getModeConfig(m, 0);
    assert.equal(c.iframe.filter, '', m);
    assert.equal(c.uiFilter, 'none', m);
    assert.equal(c.bgColor, null, m);
  }
});

test('intensity is clamped to 0..100', () => {
  for (const m of MODES) {
    assert.deepEqual(getModeConfig(m, 150), getModeConfig(m, 100), m);
    assert.deepEqual(getModeConfig(m, -20), getModeConfig(m, 0), m);
  }
});

test('darkInvert at 100 inverts', () => {
  assert.equal(getModeConfig('darkInvert', 100).iframe.filter, 'invert(1) hue-rotate(180deg)');
});

test('simpleDim filter uses brightness()', () => {
  assert.ok(getModeConfig('simpleDim', 50).iframe.filter.startsWith('brightness('));
});

test('night modes reference their SVG filter, even at 0', () => {
  for (const i of [0, 50, 100]) {
    const r = getModeConfig('nightRed', i);
    assert.ok(r.iframe.filter.includes('url(#gg-night-red)'), `red iframe ${i}`);
    assert.ok(r.uiFilter.includes('url(#gg-night-red)'), `red ui ${i}`);
    const g = getModeConfig('nightGreen', i);
    assert.ok(g.iframe.filter.includes('url(#gg-night-green)'), `green iframe ${i}`);
    assert.ok(g.uiFilter.includes('url(#gg-night-green)'), `green ui ${i}`);
  }
});

test('night modes bgColor format', () => {
  for (const i of [0, 30, 100]) {
    assert.match(getModeConfig('nightRed', i).bgColor, /^rgb\(\d+, 0, 0\)$/);
    assert.match(getModeConfig('nightGreen', i).bgColor, /^rgb\(0, \d+, 0\)$/);
  }
});
