// Minimal browser stubs for driving settings.js / main.js / detector.js in Node.
// Only exports; importing this file has no side effects.

export function makeEl() {
  const listeners = {};
  const children = new Map();
  const classes = new Set();
  const el = {
    style: { setProperty() {} },
    dataset: {},
    value: '',
    checked: false,
    textContent: '',
    innerHTML: '',
    offsetWidth: 640,
    offsetHeight: 360,
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, on) => (on ? classes.add(c) : classes.delete(c)),
      contains: (c) => classes.has(c),
    },
    addEventListener: (type, fn) => (listeners[type] ||= []).push(fn),
    removeEventListener() {},
    emit: (type, event = {}) => (listeners[type] || []).forEach((fn) => fn(event)),
    querySelector(sel) {
      if (!children.has(sel)) children.set(sel, makeEl());
      return children.get(sel);
    },
    querySelectorAll: () => [],
    appendChild() {},
    remove() {},
    setAttribute() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 640, height: 360 }),
  };
  return el;
}

const define = (name, value) =>
  Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });

/**
 * Install fake browser globals.
 * @param {{ href?: string, saved?: object }} options
 */
export function installBrowser({ href = 'https://example.test/app/', saved } = {}) {
  const env = { replaceCalls: [], throwOnReplace: false, frames: [], luma: 0, player: null };

  const iframe = makeEl();
  const byId = new Map();
  const getById = (id) => {
    if (!byId.has(id)) byId.set(id, makeEl());
    return byId.get(id);
  };
  const settingsContainer = getById('settings-container');
  const buttons = ['simpleDim', 'darkInvert', 'nightRed', 'nightGreen'].map((mode) => {
    const b = makeEl();
    b.dataset.mode = mode;
    return b;
  });
  settingsContainer.querySelectorAll = () => buttons;

  const bus = new EventTarget();
  const video = Object.assign(makeEl(), {
    readyState: 4,
    videoWidth: 1024,
    videoHeight: 768,
    currentTime: 0,
    play: async () => {},
  });
  const canvas = Object.assign(makeEl(), {
    getContext: () => ({
      drawImage() {},
      getImageData: () => {
        const data = [];
        for (let i = 0; i < 64; i++) data.push(env.luma, env.luma, env.luma, 255);
        return { data };
      },
    }),
  });

  define('document', {
    getElementById: getById,
    querySelector: (sel) => (sel === '#player-wrapper iframe' ? iframe : getById(sel.slice(1))),
    createElement: (tag) => (tag === 'video' ? video : tag === 'canvas' ? canvas : makeEl()),
    createElementNS: () => makeEl(),
    body: makeEl(),
    head: makeEl(),
    documentElement: makeEl(),
    addEventListener: (...a) => bus.addEventListener(...a),
    removeEventListener: (...a) => bus.removeEventListener(...a),
    dispatchEvent: (e) => bus.dispatchEvent(e),
  });

  const store = new Map();
  if (saved) store.set('__saved__', saved);
  const localStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : saved ? JSON.stringify(saved) : null),
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  define('localStorage', localStorage);

  define('window', {
    location: new URL(href),
    localStorage,
    innerWidth: 1024,
    innerHeight: 768,
    outerWidth: 1024,
    outerHeight: 848,
    devicePixelRatio: 1,
    screenX: 0,
    screenY: 0,
    addEventListener() {},
    YT: {
      PlayerState: { PLAYING: 1, ENDED: 0 },
      Player: class {
        constructor(_id, opts) {
          env.player = { opts, ready: () => opts.events.onReady({ target: this }) };
        }
        destroy() {}
        loadVideoById() {}
        getCurrentTime() { return 0; }
        getDuration() { return 0; }
      },
    },
  });
  define('screen', { width: 1920, height: 1080 });
  define('ResizeObserver', class { observe() {} disconnect() {} });
  define('history', {
    replaceState(_s, _t, url) {
      env.replaceCalls.push(String(url));
      if (env.throwOnReplace) throw new Error('SecurityError');
      window.location = new URL(String(url));
    },
  });

  const track = { getSettings: () => ({}), addEventListener() {}, stop() {} };
  define('navigator', {
    userAgent: 'node',
    mediaDevices: {
      getDisplayMedia: async () => ({ getVideoTracks: () => [track], getTracks: () => [track] }),
    },
  });
  define('requestAnimationFrame', (fn) => env.frames.push(fn));
  define('cancelAnimationFrame', () => { env.frames.length = 0; });

  /** Run n detector frames, each with a fresh capture frame. */
  env.runFrames = (n, beforeFrame = () => {}) => {
    for (let i = 0; i < n; i++) {
      const fn = env.frames.shift();
      if (!fn) return;
      video.currentTime += 1;
      beforeFrame();
      fn();
    }
  };

  env.iframe = iframe;
  env.buttons = buttons;
  env.byId = getById;
  env.settingsContainer = settingsContainer;
  env.slider = settingsContainer.querySelector('#intensity-slider');
  env.toggle = settingsContainer.querySelector('#auto-detect-toggle');
  env.modeSelector = settingsContainer.querySelector('.mode-selector');
  env.query = () => window.location.searchParams;
  return env;
}

/** Let pending promise chains run (safe with mocked timers). */
export const flush = () => new Promise((resolve) => setImmediate(resolve));
