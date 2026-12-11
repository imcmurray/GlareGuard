import { test } from 'node:test';
import assert from 'node:assert/strict';
import { INVALID_URL_MESSAGE, playerErrorMessage } from '../src/utils/errors.js';

test('INVALID_URL_MESSAGE is a non-empty string', () => {
  assert.equal(typeof INVALID_URL_MESSAGE, 'string');
  assert.ok(INVALID_URL_MESSAGE.length > 0);
});

test('playerErrorMessage returns non-empty strings', () => {
  for (const c of [2, 5, 100, 101, 150, 999, undefined, null, 'x']) {
    const m = playerErrorMessage(c);
    assert.equal(typeof m, 'string', String(c));
    assert.ok(m.trim().length > 0, String(c));
  }
});

test('101 and 150 share a message', () => {
  assert.equal(playerErrorMessage(101), playerErrorMessage(150));
});

test('2, 5, 100, 101 are mutually distinct', () => {
  const set = new Set([2, 5, 100, 101].map(playerErrorMessage));
  assert.equal(set.size, 4);
});
