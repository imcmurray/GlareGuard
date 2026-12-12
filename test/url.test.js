import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractVideoId, parseIntensityParam, parseModeParam, buildShareParams } from '../src/utils/url.js';
import { VALID_MODES } from '../src/utils/storage.js';

const ID = 'dQw4w9WgXcQ';

test('extractVideoId accepts valid inputs', () => {
  const ok = [
    ID,
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=30`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?si=x`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `https://youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube.com/live/${ID}?feature=share`,
  ];
  for (const input of ok) assert.equal(extractVideoId(input), ID, input);
});

test('extractVideoId rejects invalid inputs', () => {
  const bad = [
    null, undefined, 42, '', '   ', 'not a url',
    `https://notyoutube.com/watch?v=${ID}`,
    `https://youtube.com.evil.com/watch?v=${ID}`,
    `https://m.www.youtube.com/watch?v=${ID}`,
    'https://www.youtube.com/watch',
    'https://www.youtube.com/watch?v=short',
    `https://www.youtube.com/embed/${ID}X`,
    'https://www.youtube.com/channel/UCxxxxxxxxxx',
    'https://vimeo.com/123456',
    `https://wwwyoutube.com/watch?v=${ID}`,
    `https://www.youtube.com/watch?v=${ID}X`,
    'https://www.youtube.com/playlist?list=PLabcdefghijk',
    `youtube.com/watch?v=${ID}`,
  ];
  for (const input of bad) assert.equal(extractVideoId(input), null, String(input));
});

test('parseIntensityParam accepts 0-100 digit strings', () => {
  assert.equal(parseIntensityParam('0'), 0);
  assert.equal(parseIntensityParam('50'), 50);
  assert.equal(parseIntensityParam('100'), 100);
  assert.equal(parseIntensityParam('050'), 50);
});

test('parseModeParam accepts exactly the VALID_MODES values', () => {
  assert.equal(VALID_MODES.length, 4);
  for (const mode of VALID_MODES) assert.equal(parseModeParam(mode), mode);
});

test('parseModeParam rejects everything else', () => {
  for (const v of [null, undefined, '', 'bogus', 'NIGHTRED', ' nightRed', 'nightRed ', 42, ['nightRed']]) {
    assert.equal(parseModeParam(v), null, String(v));
  }
});

test('buildShareParams omits defaults', () => {
  const out = buildShareParams(`v=${ID}&intensity=70&mode=nightRed`, { intensity: 50, mode: 'simpleDim' });
  assert.equal(out.toString(), `v=${ID}`);
});

test('buildShareParams sets non-defaults and keeps other params in order', () => {
  const out = buildShareParams(`v=${ID}&t=30`, { intensity: 70, mode: 'nightGreen' });
  assert.equal(out.toString(), `v=${ID}&t=30&intensity=70&mode=nightGreen`);
});

test('buildShareParams drops an invalid or missing mode', () => {
  for (const mode of ['bogus', undefined, null]) {
    const out = buildShareParams(`v=${ID}&mode=nightRed`, { intensity: 50, mode });
    assert.equal(out.has('mode'), false, String(mode));
  }
});

test('buildShareParams returns a new URLSearchParams without mutating the input', () => {
  const input = new URLSearchParams(`v=${ID}&mode=nightRed&intensity=20`);
  const out = buildShareParams(input, { intensity: 70, mode: 'darkInvert' });
  assert.ok(out instanceof URLSearchParams);
  assert.notEqual(out, input);
  assert.equal(input.toString(), `v=${ID}&mode=nightRed&intensity=20`);
});

test('buildShareParams normalises intensity', () => {
  const get = (intensity) =>
    buildShareParams(`v=${ID}&intensity=abc`, { intensity, mode: 'simpleDim' }).get('intensity');
  assert.equal(get(0), '0');
  assert.equal(get(100), '100');
  assert.equal(get(150), '100');
  assert.equal(get(-5), '0');
  assert.equal(get(70.4), '70');
  assert.equal(get(50.2), null);
  assert.equal(get(NaN), null);
  assert.equal(get(Infinity), null);
});

test('parseIntensityParam rejects invalid values', () => {
  for (const v of [null, undefined, '', 'abc', '-5', '101', '50.5', '1e2', ' 50', 'NaN']) {
    assert.equal(parseIntensityParam(v), null, String(v));
  }
});
