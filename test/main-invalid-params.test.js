// Behaviour #16/#18: invalid ?mode= / ?intensity= are ignored and cleaned from the URL.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installBrowser, flush } from './fixtures/fake-dom.js';

const ID = 'dQw4w9WgXcQ';

test('invalid URL params leave saved settings and are replaced on video load', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'setInterval'] });
  const env = installBrowser({
    href: `https://example.test/app/?v=${ID}&mode=bogus&intensity=abc`,
    saved: { mode: 'simpleDim', intensity: 60, autoDetect: false },
  });
  await import('../src/main.js');
  await flush();
  env.player.ready();
  await flush();
  t.mock.timers.tick(250);

  assert.match(env.iframe.style.filter, /^brightness\(/);
  assert.equal(env.query().get('mode'), null);
  assert.equal(env.query().get('intensity'), '60');
  assert.equal(env.query().get('v'), ID);
});
