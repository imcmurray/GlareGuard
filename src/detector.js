/**
 * Brightness detection engine using Screen Capture API.
 * Samples the player region and recommends the intensity, for the user's chosen
 * filter mode, that holds perceived brightness near the user's target.
 */

const SAMPLE_SIZE = 8;
const ATTACK_ALPHA = 0.15;       // EMA factor when luminance increases (smooth tracking)
const DECAY_ALPHA = 0.05;        // EMA factor when luminance decreases (slow release)
const MODE_CHANGE_COOLDOWN = 15; // ~500ms cooldown on mode transitions
const MAX_INTENSITY_STEP = 3;    // Cap intensity change per recommendation cycle
const FILTER_CHANGE_COOLDOWN = 6;     // frames (~200ms) to wait after the applied filter changes
const INTENSITY_CHANGE_TOLERANCE = 3; // intensity points; larger jumps trigger the cooldown
const MAX_SAMPLE_DELTA = 40;          // max luma distance of a sample from the EMA
const INVERT_MIN_DIVISOR = 0.1;       // darkInvert is not invertible near 50%

/**
 * Check if the Screen Capture API is available.
 * @returns {boolean}
 */
export function isDetectorSupported() {
  return !!(navigator.mediaDevices && navigator.mediaDevices.getDisplayMedia);
}

/**
 * Invert the GlareGuard filter currently applied to the player to estimate the
 * source video's luminance on the detector's 0–255 Rec.601 luma scale.
 * Pure; no DOM access.
 * @param {number} measured   luma measured from the capture (0–255 nominal)
 * @param {string|null} mode  'simpleDim'|'darkInvert'|'nightRed'|'nightGreen'|null
 * @param {number} intensity  0–100 (clamped like getModeConfig)
 * @returns {number|null}     estimated source luma clamped to [0,255], or null if the sample can't be inverted
 */
export function estimateSourceLuminance(measured, mode, intensity) {
  if (typeof measured !== 'number' || !Number.isFinite(measured)) return null;
  const i = Number.isFinite(intensity) ? intensity : 0;
  const t = Math.min(100, Math.max(0, i));
  const a = t / 100;
  const b = 1 - 0.95 * a;

  let raw;
  switch (mode) {
    case 'simpleDim':
      raw = t === 0 ? measured : measured / b;
      break;
    case 'darkInvert': {
      if (t === 0) {
        raw = measured;
        break;
      }
      const div = 1 - 2 * a;
      if (Math.abs(div) < INVERT_MIN_DIVISOR) return null;
      raw = (measured - 255 * a) / div;
      break;
    }
    case 'nightRed':
      raw = measured / (0.299 * b);
      break;
    case 'nightGreen':
      raw = measured / (0.587 * b);
      break;
    default:
      raw = measured;
  }
  return Math.min(255, Math.max(0, raw));
}

/**
 * Intensity (integer 0–100) at which `mode`'s output luma best matches `target`.
 * Pure. Same forward model as estimateSourceLuminance / getModeConfig.
 * @param {number} sourceL  estimated source luma, 0–255 scale
 * @param {number} target   desired perceived luma, 0–255 scale
 * @param {string|null|undefined} mode  'simpleDim'|'darkInvert'|'nightRed'|'nightGreen'; anything else => simpleDim
 * @returns {number} integer in [0, 100]
 */
export function recommendIntensity(sourceL, target, mode) {
  if (!Number.isFinite(sourceL) || !Number.isFinite(target)) return 0;

  let t;
  if (mode === 'darkInvert') {
    // Inverting only darkens sources brighter than mid-grey.
    if (sourceL <= 127.5 || target >= sourceL) return 0;
    t = (target - sourceL) / (255 - 2 * sourceL) * 100;
  } else {
    const k = mode === 'nightRed' ? 0.299 : mode === 'nightGreen' ? 0.587 : 1;
    const full = k * sourceL; // output luma at intensity 0
    if (full <= target) return 0;
    t = (1 - target / full) / 0.95 * 100;
  }
  return Math.min(100, Math.max(0, Math.round(t)));
}

/**
 * Fresh per-sample state for {@link stepSample}.
 * @returns {{ smoothLuminance: number, cooldown: number, lastSeenFilter: { mode: string|null, intensity: number }|null }}
 */
export function createSampleState() {
  return { smoothLuminance: -1, cooldown: 0, lastSeenFilter: null };
}

/**
 * Advance the sampling pipeline by one new capture frame:
 * filter-change cooldown -> measure -> filter compensation -> swing limit -> EMA.
 * Pure apart from calling `measure`, which runs only when the frame is sampled.
 *
 * @param {ReturnType<typeof createSampleState>} state  previous state (not mutated)
 * @param {{ mode: string|null, intensity: number }|null} applied  filter currently on the player
 * @param {() => number|null} measure  returns the captured luma, or null if no usable frame
 * @returns {{ state: ReturnType<typeof createSampleState>, result: 'cooldown'|'no-sample'|'skip'|'sample' }}
 *   'cooldown'  - waiting for a filter change to reach the capture (measure not called)
 *   'no-sample' - measure returned null
 *   'skip'      - sample can't be compensated (e.g. darkInvert near 50%)
 *   'sample'    - state.smoothLuminance was updated
 */
export function stepSample(state, applied, measure) {
  const filter = applied || { mode: null, intensity: 0 };
  const prev = state.lastSeenFilter;

  // Detect filter changes from any source (detector, slider floor, mode
  // switch) and wait out the propagation lag before trusting samples.
  let cooldown = state.cooldown;
  if (prev &&
      (filter.mode !== prev.mode ||
       Math.abs(filter.intensity - prev.intensity) > INTENSITY_CHANGE_TOLERANCE)) {
    cooldown = Math.max(cooldown, FILTER_CHANGE_COOLDOWN);
  }
  const next = { ...state, lastSeenFilter: { mode: filter.mode, intensity: filter.intensity } };

  if (cooldown > 0) {
    next.cooldown = cooldown - 1;
    return { state: next, result: 'cooldown' };
  }
  next.cooldown = 0;

  const measured = measure();
  if (measured === null) return { state: next, result: 'no-sample' };

  // The capture includes our own filter, so invert it.
  let luminance = estimateSourceLuminance(measured, filter.mode, filter.intensity);
  if (luminance === null) return { state: next, result: 'skip' };

  // Swing limit: at high intensity the inversion gain is large (20x for
  // simpleDim, ~67x for nightRed), so capture noise yields big outliers.
  // Clamp each sample to within MAX_SAMPLE_DELTA of the EMA (the first
  // sample is unlimited). With ATTACK_ALPHA 0.15 this caps one frame's EMA
  // move at ~6 luma units while still tracking real scene changes.
  const smooth = state.smoothLuminance;
  if (smooth >= 0) {
    luminance = Math.min(smooth + MAX_SAMPLE_DELTA, Math.max(smooth - MAX_SAMPLE_DELTA, luminance));
  }

  // EMA with asymmetric attack/decay
  const alpha = luminance > smooth ? ATTACK_ALPHA : DECAY_ALPHA;
  next.smoothLuminance = smooth < 0 ? luminance : alpha * luminance + (1 - alpha) * smooth;
  return { state: next, result: 'sample' };
}

/**
 * Initialize the brightness detector.
 * @param {{
 *   onFilterRecommend: Function,
 *   onError: Function,
 *   onStatusChange: Function,
 *   threshold?: number,
 *   getAppliedFilter?: () => ({ mode: string|null, intensity: number }),
 *   getMode?: () => string
 * }} options
 * @returns {{ start: Function, stop: Function, isActive: Function, destroy: Function, setThreshold: Function }}
 */
export function initDetector({
  onFilterRecommend,
  onError,
  onStatusChange,
  threshold: initialThreshold = 50,
  getAppliedFilter = () => ({ mode: null, intensity: 0 }),
  getMode = () => 'simpleDim',
}) {
  let stream = null;
  let captureVideo = null;
  let canvas = null;
  let ctx = null;
  let rafId = null;
  let active = false;
  let destroyed = false;
  let lastFrameTime = -1;

  // Configurable target brightness
  let threshold = initialThreshold;

  // EMA state
  let sampleState = createSampleState();
  let lastRecommendation = null;
  let forceNextRecommendation = false;
  let lastMode = null;

  function cleanup() {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (stream) {
      stream.getTracks().forEach(t => t.stop());
      stream = null;
    }
    if (captureVideo) {
      captureVideo.srcObject = null;
      captureVideo.remove();
      captureVideo = null;
    }
    canvas = null;
    ctx = null;
    active = false;
    sampleState = createSampleState();
    lastRecommendation = null;
    forceNextRecommendation = false;
    lastMode = null;
    lastFrameTime = -1;
  }

  /**
   * Detect capture type from stream dimensions and compute the player region
   * coordinates within the capture frame.
   *
   * - Tab capture: capture ≈ viewport size → direct mapping
   * - Window capture (Firefox/PipeWire): capture ≈ window outer size → offset by browser chrome
   * - Screen capture: capture ≈ screen size → offset by window position + chrome
   */
  function getPlayerRegion(captureW, captureH) {
    const wrapper = document.getElementById('player-wrapper');
    if (!wrapper) return null;

    const rect = wrapper.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const outerW = window.outerWidth;
    const outerH = window.outerHeight;
    const chromeH = outerH - viewportH; // browser toolbar height
    const chromeW = outerW - viewportW; // side chrome (usually 0)

    // Heuristic: compare capture dimensions to known references
    // Allow ±100px tolerance for rounding and scrollbar differences
    const TOL = 100;
    const capMatchesViewport =
      Math.abs(captureW - viewportW * dpr) < TOL &&
      Math.abs(captureH - viewportH * dpr) < TOL;
    const capMatchesWindow =
      Math.abs(captureW - outerW * dpr) < TOL &&
      Math.abs(captureH - outerH * dpr) < TOL;
    const capMatchesScreen =
      Math.abs(captureW - screen.width * dpr) < TOL &&
      Math.abs(captureH - screen.height * dpr) < TOL;

    let sx, sy, sw, sh;

    if (capMatchesViewport) {
      // Tab capture — viewport maps 1:1 to capture frame
      sx = rect.left / viewportW * captureW;
      sy = rect.top / viewportH * captureH;
      sw = rect.width / viewportW * captureW;
      sh = rect.height / viewportH * captureH;
    } else if (capMatchesWindow) {
      // Window capture (Firefox/PipeWire) — need to offset for browser chrome
      const contentX = chromeW / 2; // side chrome, usually 0
      const contentY = chromeH;     // toolbar height at top
      sx = (contentX + rect.left) / outerW * captureW;
      sy = (contentY + rect.top) / outerH * captureH;
      sw = rect.width / outerW * captureW;
      sh = rect.height / outerH * captureH;
    } else if (capMatchesScreen) {
      // Screen capture — offset by window position on screen + chrome
      const winX = window.screenX;
      const winY = window.screenY;
      sx = (winX + chromeW / 2 + rect.left) / screen.width * captureW;
      sy = (winY + chromeH + rect.top) / screen.height * captureH;
      sw = rect.width / screen.width * captureW;
      sh = rect.height / screen.height * captureH;
    } else {
      // Unknown dimensions — just sample the center 50% of the capture frame
      // to avoid chrome/edges
      sx = captureW * 0.25;
      sy = captureH * 0.25;
      sw = captureW * 0.5;
      sh = captureH * 0.5;
    }

    return {
      sx: Math.round(Math.max(0, sx)),
      sy: Math.round(Math.max(0, sy)),
      sw: Math.round(Math.min(sw, captureW - sx)),
      sh: Math.round(Math.min(sh, captureH - sy)),
    };
  }

  function sampleBrightness() {
    if (!captureVideo || !ctx || captureVideo.readyState < 2) return null;

    const captureW = captureVideo.videoWidth;
    const captureH = captureVideo.videoHeight;
    if (!captureW || !captureH) return null;

    const region = getPlayerRegion(captureW, captureH);
    if (!region || region.sw <= 0 || region.sh <= 0) return null;

    try {
      ctx.drawImage(
        captureVideo,
        region.sx, region.sy, region.sw, region.sh,
        0, 0, SAMPLE_SIZE, SAMPLE_SIZE
      );
    } catch {
      return null;
    }

    const imageData = ctx.getImageData(0, 0, SAMPLE_SIZE, SAMPLE_SIZE);
    const data = imageData.data;
    let totalLuminance = 0;
    const pixelCount = SAMPLE_SIZE * SAMPLE_SIZE;

    for (let i = 0; i < data.length; i += 4) {
      totalLuminance += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
    }

    // The captured frames include GlareGuard's own CSS filters (verified with
    // getDisplayMedia in Chromium; Firefox on Linux offers only window or
    // monitor capture). So this returns the filtered (perceived) luma, and
    // tick() inverts the currently applied filter via estimateSourceLuminance
    // to avoid a feedback loop. This function itself still returns the raw
    // measured average.
    return totalLuminance / pixelCount;
  }

  function tick() {
    if (!active || !captureVideo) return; // terminal — stops loop

    // Frame dedup: skip if capture stream hasn't produced a new frame
    if (captureVideo.currentTime === lastFrameTime) {
      rafId = requestAnimationFrame(tick);
      return;
    }
    lastFrameTime = captureVideo.currentTime;

    const step = stepSample(sampleState, getAppliedFilter(), sampleBrightness);
    sampleState = step.state;
    if (step.result !== 'sample') {
      if (step.result === 'no-sample') onStatusChange('active:--');
      rafId = requestAnimationFrame(tick);
      return;
    }
    const smoothLuminance = sampleState.smoothLuminance;

    // Report smoothed luminance
    onStatusChange('active:' + Math.round(smoothLuminance));

    // Recommend an intensity for the user's mode; never switch modes
    const mode = getMode() || 'simpleDim';
    if (mode !== lastMode) {
      forceNextRecommendation = true;
      lastMode = mode;
    }
    const intensity = recommendIntensity(smoothLuminance, threshold, mode);
    let rec = intensity > 0 ? { mode, intensity } : null;

    // Check if recommendation changed materially
    const modeChanged = (rec === null) !== (lastRecommendation === null) ||
      (rec && lastRecommendation && rec.mode !== lastRecommendation.mode);
    const intensityChanged = rec && lastRecommendation &&
      rec.mode === lastRecommendation.mode &&
      Math.abs(rec.intensity - lastRecommendation.intensity) > 5;

    if (modeChanged || intensityChanged || forceNextRecommendation) {
      forceNextRecommendation = false;
      // Rate-limit intensity changes to prevent sudden jumps
      if (rec && lastRecommendation && rec.mode === lastRecommendation.mode) {
        const delta = rec.intensity - lastRecommendation.intensity;
        if (Math.abs(delta) > MAX_INTENSITY_STEP) {
          rec = { ...rec, intensity: lastRecommendation.intensity + Math.sign(delta) * MAX_INTENSITY_STEP };
        }
      }
      lastRecommendation = rec;
      if (modeChanged) sampleState = { ...sampleState, cooldown: MODE_CHANGE_COOLDOWN };
      onFilterRecommend(rec);
    }

    rafId = requestAnimationFrame(tick);
  }

  async function acquireStream() {
    // Chrome 109+: preferCurrentTab auto-selects the current tab (no picker).
    // Firefox/Safari: ignore preferCurrentTab and show their native picker.
    return await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: false,
      preferCurrentTab: true,
    });
  }

  async function start() {
    if (active || destroyed) return;

    try {
      onStatusChange('pending');
      stream = await acquireStream();

      // Validate capture type if the browser reports it
      const track = stream.getVideoTracks()[0];
      const trackSettings = track.getSettings();
      if (trackSettings.displaySurface && trackSettings.displaySurface !== 'browser') {
        // Allow window/monitor — coordinate mapping handles it
      }

      // Create hidden video element to receive the capture stream
      captureVideo = document.createElement('video');
      captureVideo.setAttribute('playsinline', '');
      captureVideo.muted = true;
      captureVideo.style.position = 'fixed';
      captureVideo.style.top = '-9999px';
      captureVideo.style.width = '1px';
      captureVideo.style.height = '1px';
      captureVideo.style.opacity = '0';
      captureVideo.style.pointerEvents = 'none';
      document.body.appendChild(captureVideo);
      captureVideo.srcObject = stream;

      // Explicitly play and wait for video to be ready — Firefox won't
      // autoplay hidden video elements reliably
      await captureVideo.play();
      await new Promise((resolve) => {
        if (captureVideo.readyState >= 2) {
          resolve();
        } else {
          captureVideo.addEventListener('loadeddata', resolve, { once: true });
        }
      });

      // Create offscreen canvas for sampling
      canvas = document.createElement('canvas');
      canvas.width = SAMPLE_SIZE;
      canvas.height = SAMPLE_SIZE;
      ctx = canvas.getContext('2d', { willReadFrequently: true });

      // Listen for stream ending (user clicks "Stop sharing")
      track.addEventListener('ended', () => {
        cleanup();
        onStatusChange('');
        onError(new Error('Screen sharing stopped'));
      });

      active = true;
      onStatusChange('active');

      // Start rAF loop — self-scheduling via requestAnimationFrame
      tick();
    } catch (err) {
      cleanup();
      onError(err);
    }
  }

  function stop() {
    cleanup();
    onStatusChange('');
  }

  return {
    start,
    stop,
    isActive() { return active; },
    setThreshold(n) { threshold = n; forceNextRecommendation = true; sampleState = { ...sampleState, cooldown: 0 }; },
    destroy() {
      destroyed = true;
      cleanup();
    },
  };
}
