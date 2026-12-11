import { test, describe, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  VALID_MODES, DEFAULTS, loadSettings, saveSettings,
} from '../src/utils/storage.js';

let store;
let stub;

function install(s) {
  Object.defineProperty(globalThis, 'localStorage', {
    value: s, configurable: true, writable: true,
  });
}

function seed(obj) {
  store.set('glareguard-settings', typeof obj === 'string' ? obj : JSON.stringify(obj));
}

describe('storage', () => {
  beforeEach(() => {
    store = new Map();
    stub = {
      getItem: (k) => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: (k) => { store.delete(k); },
    };
    install(stub);
  });

  test('exports', () => {
    assert.deepEqual(VALID_MODES, ['simpleDim', 'darkInvert', 'nightRed', 'nightGreen']);
    assert.deepEqual(DEFAULTS, { intensity: 50, mode: 'simpleDim', autoDetect: false });
  });

  test('empty storage returns a fresh copy of defaults', () => {
    const s = loadSettings();
    assert.deepEqual(s, DEFAULTS);
    assert.notEqual(s, DEFAULTS);
    s.intensity = 99;
    assert.equal(DEFAULTS.intensity, 50);
  });

  test('legacy mode names migrate to simpleDim', () => {
    for (const mode of ['globalDim', 'selectiveBright', 'nightTint', 'reduceGlare', 'nightWarm']) {
      seed({ intensity: 50, mode, autoDetect: false });
      assert.equal(loadSettings().mode, 'simpleDim', mode);
    }
  });

  test('unknown mode falls back; valid modes round-trip', () => {
    seed({ intensity: 50, mode: 'bogus' });
    assert.equal(loadSettings().mode, 'simpleDim');
    for (const mode of VALID_MODES) {
      seed({ intensity: 50, mode, autoDetect: false });
      assert.equal(loadSettings().mode, mode);
    }
  });

  test('intensity validation', () => {
    const cases = [[150, 100], [-10, 0], [42, 42], ['70', 50], [null, 50]];
    for (const [input, expected] of cases) {
      seed({ intensity: input, mode: 'simpleDim', autoDetect: false });
      assert.equal(loadSettings().intensity, expected, String(input));
    }
    seed({ mode: 'simpleDim' });
    assert.equal(loadSettings().intensity, 50);
  });

  test('non-boolean autoDetect becomes false', () => {
    seed({ intensity: 50, mode: 'simpleDim', autoDetect: 'yes' });
    assert.equal(loadSettings().autoDetect, false);
  });

  test('malformed JSON returns defaults', () => {
    seed('{not json');
    assert.deepEqual(loadSettings(), DEFAULTS);
  });

  test('getItem throwing returns defaults', () => {
    stub.getItem = () => { throw new Error('denied'); };
    assert.deepEqual(loadSettings(), DEFAULTS);
  });

  test('save/load round trip', () => {
    const s = { intensity: 30, mode: 'nightGreen', autoDetect: true };
    saveSettings(s);
    assert.deepEqual(loadSettings(), s);
  });

  test('saveSettings swallows setItem errors', () => {
    stub.setItem = () => { throw new Error('quota'); };
    assert.doesNotThrow(() => saveSettings({ intensity: 1, mode: 'simpleDim', autoDetect: false }));
  });
});
