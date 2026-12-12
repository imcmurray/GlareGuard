import { VALID_MODES } from './storage.js';

const ID_RE = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_HOSTS = ['youtube.com', 'm.youtube.com', 'music.youtube.com', 'youtube-nocookie.com'];

/**
 * Extract a YouTube video ID from various URL formats or a bare ID.
 * Returns the 11-character video ID string, or null if invalid.
 */
export function extractVideoId(input) {
  if (!input || typeof input !== 'string') return null;

  const trimmed = input.trim();
  if (!trimmed) return null;

  // Bare video ID: exactly 11 chars of [A-Za-z0-9_-]
  if (ID_RE.test(trimmed)) {
    return trimmed;
  }

  try {
    const url = new URL(trimmed);
    const hostname = url.hostname.replace(/^www\./, '');

    // https://youtu.be/VIDEO_ID
    if (hostname === 'youtu.be') {
      const id = url.pathname.slice(1);
      return ID_RE.test(id) ? id : null;
    }

    if (YOUTUBE_HOSTS.includes(hostname)) {
      // https://youtube.com/watch?v=VIDEO_ID
      if (url.pathname === '/watch') {
        const id = url.searchParams.get('v');
        return id && ID_RE.test(id) ? id : null;
      }

      // /embed/ID, /shorts/ID, /live/ID
      const match = url.pathname.match(/^\/(embed|shorts|live)\/([A-Za-z0-9_-]{11})(?:\/|$)/);
      return match ? match[2] : null;
    }
  } catch {
    // Not a valid URL — already checked bare ID above
  }

  return null;
}

/**
 * Parse the ?intensity= query value.
 * Returns an integer 0–100, or null if missing/invalid.
 */
export function parseIntensityParam(raw) {
  if (typeof raw !== 'string' || !/^\d{1,3}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= 100 ? n : null;
}

/**
 * Parse the ?mode= query value.
 * Returns raw if it is exactly one of VALID_MODES (case-sensitive), else null.
 */
export function parseModeParam(raw) {
  return VALID_MODES.includes(raw) ? raw : null;
}

/**
 * Copy `searchParams` and set intensity/mode from settings, leaving defaults
 * (intensity 50, mode simpleDim) out. Does not mutate the input.
 * @param {URLSearchParams|string} searchParams
 * @param {{ intensity: number, mode: string }} settings
 * @returns {URLSearchParams}
 */
export function buildShareParams(searchParams, { intensity, mode }) {
  const params = new URLSearchParams(searchParams);

  const n = Number.isFinite(intensity)
    ? Math.min(100, Math.max(0, Math.round(intensity)))
    : null;
  if (n === null || n === 50) {
    params.delete('intensity');
  } else {
    params.set('intensity', String(n));
  }

  if (parseModeParam(mode) !== null && mode !== 'simpleDim') {
    params.set('mode', mode);
  } else {
    params.delete('mode');
  }

  return params;
}
