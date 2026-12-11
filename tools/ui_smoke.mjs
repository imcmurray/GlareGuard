#!/usr/bin/env node
/**
 * GlareGuard runtime UI smoke test (headless Chromium via Playwright).
 *
 * Serves the app under test with Vite and drives it in a real browser. The
 * YouTube IFrame API is replaced by a deterministic fake, so no network
 * access to YouTube is needed.
 *
 *   node tools/ui_smoke.mjs            # test the current directory
 *   npm run test:ui
 *
 * The app under test is process.cwd(). Playwright and Vite are resolved from
 * the folder this script lives in, so /devteam can run this script (by its
 * absolute path) against a clone that has no node_modules.
 *
 * Screenshots go to $DEVTEAM_SHOTS, or else tools/.shots/. The exit code is
 * non-zero if any check fails.
 */
import { createServer } from 'vite';
import { chromium } from 'playwright';
import { mkdirSync, existsSync } from 'node:fs';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const APP = process.cwd();
const BASE = '/GlareGuard/';
const SHOTS = process.env.DEVTEAM_SHOTS || join(dirname(fileURLToPath(import.meta.url)), '.shots');
mkdirSync(SHOTS, { recursive: true });

if (!existsSync(join(APP, 'src', 'index.html'))) {
  console.error(`ui_smoke: ${APP} does not look like GlareGuard (no src/index.html)`);
  process.exit(64);
}

// ---------- Fake YouTube IFrame API ----------
// Each YT.Player swaps the target div for an iframe, just as the real one does.
// window.__yt drives the fake player from the tests.
const FAKE_YT = `
(() => {
  const PlayerState = { UNSTARTED: -1, ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 };
  class Player {
    constructor(id, opts) {
      const el = document.getElementById(id);
      const iframe = document.createElement('iframe');
      iframe.id = id;
      iframe.src = 'about:blank';
      iframe.setAttribute('data-fake-yt', '');
      el.replaceWith(iframe);
      this._opts = opts; this._id = opts.videoId; this._t = 0; this._d = 300;
      window.__yt = this;
      setTimeout(() => {
        opts.events?.onReady?.({ target: this });
        this._state(PlayerState.PLAYING);
      }, 50);
    }
    _state(s) { this._opts.events?.onStateChange?.({ target: this, data: s }); }
    _error(code) { this._opts.events?.onError?.({ target: this, data: code }); }
    loadVideoById(id) { this._id = id; this._t = 0; setTimeout(() => this._state(PlayerState.PLAYING), 20); }
    getCurrentTime() { return this._t; }
    getDuration() { return this._d; }
    getVideoUrl() { return 'https://www.youtube.com/watch?v=' + this._id; }
    destroy() {}
  }
  window.YT = { Player, PlayerState };
  setTimeout(() => window.onYouTubeIframeAPIReady && window.onYouTubeIframeAPIReady(), 0);
})();
`;

// ---------- tiny check harness ----------
const results = [];
async function check(name, fn) {
  try {
    await fn();
    results.push({ name, ok: true });
    console.log(`  ✓ ${name}`);
  } catch (err) {
    results.push({ name, ok: false, err });
    console.log(`  ✗ ${name}\n      ${String(err?.message || err).split('\n')[0]}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }

const VID = 'dQw4w9WgXcQ';
const VID2 = 'jNQXAC9IVRw';

// ---------- run ----------
const server = await createServer({
  configFile: false,
  root: resolve(APP, 'src'),
  publicDir: resolve(APP, 'public'),
  base: BASE,
  logLevel: 'error',
  server: { port: 0, strictPort: false, host: '127.0.0.1' },
});
await server.listen();
const origin = server.resolvedUrls.local[0].replace(/\/GlareGuard\/?$/, '').replace(/\/$/, '');
const URL_ROOT = origin + BASE;

const browser = await chromium.launch();
// Hard ceiling so a broken build can never hang the /devteam gate.
const watchdog = setTimeout(() => { console.error('ui_smoke: timed out after 120s'); process.exit(3); }, 120_000);
watchdog.unref();
let exitCode = 0;

async function newPage({ viewport = { width: 1280, height: 800 }, storage, userAgent } = {}) {
  const ctx = await browser.newContext({ viewport, serviceWorkers: 'block', ...(userAgent && { userAgent }) });
  await ctx.route('https://www.youtube.com/iframe_api', r =>
    r.fulfill({ status: 200, contentType: 'text/javascript', body: FAKE_YT }));
  // Block any other real YouTube traffic so the run stays hermetic.
  await ctx.route(/https:\/\/([a-z0-9-]+\.)?(youtube|ytimg|googlevideo)\.com\/.*/, r =>
    r.request().url() === 'https://www.youtube.com/iframe_api' ? r.fallback() : r.abort());
  if (storage) {
    await ctx.addInitScript(s => {
      if (!sessionStorage.getItem('__seeded')) {
        localStorage.setItem('glareguard-settings', s);
        sessionStorage.setItem('__seeded', '1');
      }
    }, JSON.stringify(storage));
  }
  ctx.setDefaultTimeout(5000);
  const page = await ctx.newPage();
  page.__errors = [];
  page.on('pageerror', e => page.__errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') page.__errors.push(m.text()); });
  return page;
}
const iframeFilter = page => page.$eval('#player-wrapper iframe', f => f.style.filter);
const shot = (page, name) => page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });

try {
  console.log(`GlareGuard UI smoke — ${APP}\n  server ${URL_ROOT}\n  shots  ${SHOTS}\n`);

  // --- Landing + URL validation ---
  {
    const page = await newPage();
    await page.goto(URL_ROOT);
    await check('landing renders form, player hidden', async () => {
      assert(await page.isVisible('#url-input'), 'url input not visible');
      assert(await page.isHidden('#player-section'), 'player section should be hidden');
    });
    await shot(page, '01-landing');

    await page.fill('#url-input', 'not a youtube link');
    await page.click('.url-submit');
    await check('invalid URL shows role=alert error, player stays hidden', async () => {
      const err = page.locator('#url-error');
      assert(await err.getAttribute('role') === 'alert', '#url-error missing role=alert');
      assert((await err.textContent()).trim().length > 0, 'no error text');
      assert(await err.isVisible(), 'error not visible');
      assert(await page.isHidden('#player-section'), 'player should stay hidden');
    });
    await shot(page, '02-invalid-url');

    await page.fill('#url-input', `https://youtu.be/${VID}`);
    await page.click('.url-submit');
    await page.waitForSelector('#player-wrapper iframe[data-fake-yt]');
    await check('valid URL loads player, clears error, sets ?v=', async () => {
      assert(await page.isVisible('#player-section'), 'player section hidden');
      assert(((await page.textContent('#url-error')) || '').trim() === '', 'error not cleared');
      await page.waitForFunction(v => new URL(location).searchParams.get('v') === v, VID, { timeout: 2000 });
    });

    await check('default filter reaches the iframe once ready (simpleDim 50)', async () => {
      await page.waitForFunction(() => document.querySelector('#player-wrapper iframe')?.style.filter.includes('brightness'), null, { timeout: 2000 });
    });

    await page.click('.mode-btn[data-mode="nightRed"]');
    await check('mode switch applies night-red SVG filter to iframe', async () => {
      const f = await iframeFilter(page);
      assert(f.includes('#gg-night-red'), `iframe filter was "${f}"`);
      assert(await page.locator('#gg-night-red').count() === 1, 'SVG filter defs not injected');
    });
    await shot(page, '03-player-night-red');

    await page.evaluate(() => window.__yt._error(150));
    await check('player error 150 shows an embed-not-allowed message', async () => {
      const t = (await page.textContent('#url-error')) || '';
      assert(/embed/i.test(t), `message was "${t}"`);
    });
    await shot(page, '04-player-error');

    await check('no uncaught page errors', async () => {
      assert(page.__errors.length === 0, page.__errors.join(' | '));
    });
    await page.context().close();
  }

  // --- Persisted settings + URL params ---
  {
    const page = await newPage({ storage: { intensity: 60, mode: 'simpleDim', autoDetect: true } });
    await page.goto(`${URL_ROOT}?v=${VID}&intensity=abc`);
    await page.waitForSelector('#player-wrapper iframe[data-fake-yt]');
    await check('saved intensity 60 applied to iframe at load (no user input)', async () => {
      await page.waitForFunction(() => /brightness\(0\.43/.test(document.querySelector('#player-wrapper iframe')?.style.filter || ''), null, { timeout: 2000 });
    });
    await check('?intensity=abc is ignored (slider stays 60)', async () => {
      assert(await page.inputValue('#intensity-slider') === '60', `slider ${await page.inputValue('#intensity-slider')}`);
    });
    await check('persisted autoDetect=true does not render the toggle as on', async () => {
      const t = page.locator('#auto-detect-toggle');
      if (await t.count()) assert(!(await t.isChecked()), 'toggle rendered checked with detector stopped');
    });
    await page.context().close();
  }
  {
    const page = await newPage();
    await page.goto(`${URL_ROOT}?v=${VID}&intensity=30`);
    await page.waitForSelector('#player-wrapper iframe[data-fake-yt]');
    await check('?intensity=30 applied on player ready', async () => {
      await page.waitForFunction(() => document.querySelector('#intensity-slider')?.value === '30', null, { timeout: 2000 });
    });
    await page.context().close();
  }

  // --- Firefox Premium hint ---
  {
    const FF = 'Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0';
    const page = await newPage({ userAgent: FF, viewport: { width: 375, height: 640 } });
    await page.goto(`${URL_ROOT}?v=${VID}`);
    await page.waitForSelector('#player-wrapper iframe[data-fake-yt]');
    await check('Firefox UA shows Premium hint below settings', async () => {
      assert(await page.isVisible('.premium-hint'), 'hint not visible');
    });
    await shot(page, '06-premium-hint-firefox-mobile');
    await page.click('.premium-hint-dismiss');
    await page.reload();
    await page.waitForSelector('#player-wrapper iframe[data-fake-yt]');
    await check('Premium hint stays dismissed after reload', async () => {
      assert(await page.locator('.premium-hint').count() === 0, 'hint came back');
    });
    await page.context().close();

    const chrome = await newPage();
    await chrome.goto(`${URL_ROOT}?v=${VID}`);
    await chrome.waitForSelector('#player-wrapper iframe[data-fake-yt]');
    await check('Premium hint not shown on Chromium', async () => {
      assert(await chrome.locator('.premium-hint').count() === 0, 'hint shown on non-Firefox');
    });
    await chrome.context().close();
  }

  // --- End screen, desktop + mobile ---
  for (const [label, viewport] of [['desktop', { width: 1280, height: 800 }], ['mobile', { width: 375, height: 640 }]]) {
    const page = await newPage({ viewport });
    await page.goto(`${URL_ROOT}?v=${VID}`);
    await page.waitForSelector('#player-wrapper iframe[data-fake-yt]');
    await page.evaluate(() => { window.__yt._t = 290; });
    await check(`[${label}] end screen appears in the last 20s`, async () => {
      await page.waitForSelector('.end-screen', { timeout: 3000 });
    });
    await page.fill('.end-screen-input', 'garbage');
    await page.click('.end-screen-go');
    await check(`[${label}] end-screen invalid URL shows inline error`, async () => {
      const t = (await page.textContent('.end-screen-error')) || '';
      assert(t.trim().length > 0, 'no end-screen error text');
    });
    await check(`[${label}] end screen content fits inside the player`, async () => {
      const fit = await page.$eval('.end-screen', el => {
        const box = el.getBoundingClientRect();
        const wrap = document.getElementById('player-wrapper').getBoundingClientRect();
        const kids = [...el.querySelectorAll('button, input, .end-screen-error')].map(k => k.getBoundingClientRect());
        return kids.every(k => k.top >= wrap.top - 1 && k.bottom <= wrap.bottom + 1)
          && el.scrollHeight <= el.clientHeight + 1 && box.height > 0;
      });
      assert(fit, 'end-screen controls overflow/clip the player box');
    });
    await shot(page, `05-end-screen-${label}`);

    await page.fill('.end-screen-input', VID2);
    await page.click('.end-screen-go');
    await check(`[${label}] end-screen valid URL loads next video`, async () => {
      await page.waitForFunction(v => new URL(location).searchParams.get('v') === v, VID2, { timeout: 2000 });
      assert(await page.locator('.end-screen').count() === 0, 'end screen still shown');
    });
    await page.context().close();
  }

  // --- Service worker precache under the /GlareGuard/ base ---
  {
    const ctx = await browser.newContext();
    ctx.setDefaultTimeout(5000);
    const page = await ctx.newPage();
    await page.goto(URL_ROOT);
    await check('service worker installs and precaches index under base path', async () => {
      const ok = await page.evaluate(async () => {
        const reg = await Promise.race([
          navigator.serviceWorker.ready,
          new Promise((_, rej) => setTimeout(() => rej(new Error('SW not ready in 8s')), 8000)),
        ]);
        const keys = await caches.keys();
        for (const k of keys) {
          const c = await caches.open(k);
          const reqs = (await c.keys()).map(r => new URL(r.url).pathname);
          if (reqs.includes(new URL('./index.html', reg.scope).pathname)) return true;
        }
        return false;
      });
      assert(ok, 'index.html not precached under the SW scope');
    });
    await ctx.close();
  }
} catch (err) {
  console.error('ui_smoke: harness error:', err);
  exitCode = 2;
} finally {
  await browser.close();
  await server.close();
}

const failed = results.filter(r => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) exitCode = exitCode || 1;
process.exit(exitCode);
