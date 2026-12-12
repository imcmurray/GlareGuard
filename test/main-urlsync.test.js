// Behaviour #16-20 and #12: main.js + settings.js wired together over a fake DOM.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowser, flush } from './fixtures/fake-dom.js';

const ID = 'dQw4w9WgXcQ';

test('?mode= is applied and the URL follows settings, debounced and error-safe', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const env = installBrowser({ href: `https://example.test/app/?v=${ID}&t=30&mode=nightRed&intensity=70` });
  await import('../src/main.js');
  await flush();
  env.player.ready();
  await flush();

  const redButton = env.buttons[2];
  assert.ok(redButton.classList.contains('active'), 'Night Red button active');
  assert.match(env.iframe.style.filter, /url\(#gg-night-red\)/);
  assert.equal(env.query().get('mode'), 'nightRed');
  assert.equal(env.query().get('intensity'), '70');
  t.mock.timers.tick(250);

  // Mode click then slider: URL follows, v and t kept.
  env.modeSelector.emit('click', { target: { closest: () => env.buttons[3] } });
  env.slider.value = '80';
  env.slider.emit('input');
  t.mock.timers.tick(250);
  assert.equal(env.query().get('mode'), 'nightGreen');
  assert.equal(env.query().get('intensity'), '80');
  assert.equal(env.query().get('v'), ID);
  assert.equal(env.query().get('t'), '30');

  // Burst: one trailing write, 250 ms after the last event, with the last value.
  let writes = env.replaceCalls.length;
  for (let i = 0; i < 250; i++) {
    env.slider.value = String(i % 101);
    env.slider.emit('input');
    t.mock.timers.tick(1);
  }
  env.slider.value = '42';
  env.slider.emit('input');
  t.mock.timers.tick(249);
  assert.equal(env.replaceCalls.length, writes, 'wrote before the debounce elapsed');
  t.mock.timers.tick(1);
  assert.equal(env.replaceCalls.length, writes + 1);
  assert.equal(env.query().get('intensity'), '42');

  // Unchanged query -> no write.
  writes = env.replaceCalls.length;
  env.slider.emit('input');
  t.mock.timers.tick(250);
  assert.equal(env.replaceCalls.length, writes);

  // Defaults are removed.
  env.modeSelector.emit('click', { target: { closest: () => env.buttons[0] } });
  env.slider.value = '50';
  env.slider.emit('input');
  t.mock.timers.tick(250);
  assert.equal(env.query().toString(), `v=${ID}&t=30`);

  // Auto-detect on: slider moves update the URL but do not touch the filter.
  env.toggle.checked = true;
  env.toggle.emit('change');
  await flush();
  env.iframe.style.filter = 'sentinel';
  env.slider.value = '65';
  env.slider.emit('input');
  assert.equal(env.iframe.style.filter, 'sentinel');
  t.mock.timers.tick(250);
  assert.equal(env.query().get('intensity'), '65');

  // Auto-detect output never reaches the URL.
  env.luma = 250;
  env.runFrames(100);
  t.mock.timers.tick(250);
  assert.equal(env.query().get('intensity'), '65');

  // A throwing replaceState is swallowed.
  env.throwOnReplace = true;
  writes = env.replaceCalls.length;
  env.slider.value = '90';
  env.slider.emit('input');
  assert.doesNotThrow(() => t.mock.timers.tick(250));
  assert.equal(env.replaceCalls.length, writes + 1);

  // No v -> the sync does nothing.
  env.throwOnReplace = false;
  window.location = new URL('https://example.test/app/');
  writes = env.replaceCalls.length;
  env.slider.value = '10';
  env.slider.emit('input');
  t.mock.timers.tick(250);
  assert.equal(env.replaceCalls.length, writes);
});
