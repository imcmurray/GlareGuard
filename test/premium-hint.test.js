import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldShowPremiumHint } from '../src/ui/premium-hint.js';

const FIREFOX = 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';
const CHROME = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36';
const store = (v) => ({ getItem: () => v });

test('premium hint: shown on Firefox when not dismissed', () => {
  assert.equal(shouldShowPremiumHint(FIREFOX, store(null)), true);
  assert.equal(shouldShowPremiumHint(FIREFOX, null), true);
});

test('premium hint: hidden after dismissal', () => {
  assert.equal(shouldShowPremiumHint(FIREFOX, store('1')), false);
});

test('premium hint: hidden on non-Firefox browsers', () => {
  assert.equal(shouldShowPremiumHint(CHROME, store(null)), false);
  assert.equal(shouldShowPremiumHint(undefined, store(null)), false);
});

test('premium hint: storage that throws still shows the hint', () => {
  assert.equal(shouldShowPremiumHint(FIREFOX, { getItem() { throw new Error('denied'); } }), true);
});
