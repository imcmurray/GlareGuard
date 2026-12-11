import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractVideoId, parseIntensityParam } from '../src/utils/url.js';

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

test('parseIntensityParam rejects invalid values', () => {
  for (const v of [null, undefined, '', 'abc', '-5', '101', '50.5', '1e2', ' 50', 'NaN']) {
    assert.equal(parseIntensityParam(v), null, String(v));
  }
});
