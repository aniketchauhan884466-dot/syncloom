/**
 * YouTube URL parsing and timestamp helpers.
 * Shared verbatim by the browser UI and the Node backend.
 */

export const VIDEO_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

const ID_PATHS = new Set(['shorts', 'embed', 'live', 'v', 'e']);

/**
 * Extract an 11-character video id from any common YouTube URL shape,
 * or from a bare video id.
 * @param {string} input
 * @returns {string|null}
 */
export function extractVideoId(input) {
  if (typeof input !== 'string') return null;
  const raw = input.trim();
  if (!raw) return null;
  if (VIDEO_ID_PATTERN.test(raw)) return raw;

  let url;
  try {
    url = new URL(raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`);
  } catch {
    return null;
  }

  const host = url.hostname.toLowerCase().replace(/^www\./, '').replace(/^m\./, '');
  const isYouTube =
    host === 'youtube.com' ||
    host === 'youtu.be' ||
    host === 'youtube-nocookie.com' ||
    host === 'music.youtube.com' ||
    host.endsWith('.youtube.com');
  if (!isYouTube) return null;

  if (host === 'youtu.be') {
    const id = url.pathname.split('/').filter(Boolean)[0];
    return id && VIDEO_ID_PATTERN.test(id) ? id : null;
  }

  const v = url.searchParams.get('v');
  if (v && VIDEO_ID_PATTERN.test(v)) return v;

  const segments = url.pathname.split('/').filter(Boolean);
  if (segments.length >= 2 && ID_PATHS.has(segments[0].toLowerCase())) {
    const id = segments[1];
    if (VIDEO_ID_PATTERN.test(id)) return id;
  }
  return null;
}

/**
 * Parse a start offset out of a YouTube URL (?t=90, ?t=1m30s, ?start=90).
 * @param {string} input
 * @returns {number|null} seconds
 */
export function extractStartOffset(input) {
  if (typeof input !== 'string') return null;
  let url;
  try {
    url = new URL(input.trim().startsWith('http') ? input.trim() : `https://${input.trim()}`);
  } catch {
    return null;
  }
  const raw = url.searchParams.get('t') ?? url.searchParams.get('start');
  if (!raw) return null;
  return parseTimecode(raw);
}

/**
 * Parse a human timestamp into seconds.
 * Accepts 12, 12.5, 0:12, 0:12.500, 1:02:03, 01:02:03.250, 1m30s, 90s.
 * @param {string|number} input
 * @returns {number|null} seconds, or null when the value cannot be parsed
 */
export function parseTimecode(input) {
  if (typeof input === 'number') return Number.isFinite(input) && input >= 0 ? input : null;
  if (typeof input !== 'string') return null;
  const value = input.trim().replace(/\s+/g, '');
  if (!value) return null;

  const unit = value.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+(?:\.\d+)?)s)?$/i);
  if (unit && (unit[1] || unit[2] || unit[3])) {
    const [, h, m, s] = unit;
    return (Number(h || 0) * 3600) + (Number(m || 0) * 60) + Number(s || 0);
  }

  if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d{1,3})?$/.test(value)) return null;
  const parts = value.split(':');
  const last = parts[parts.length - 1];
  if (parts.length > 1 && Number(last) >= 60) return null;
  if (parts.length === 3 && Number(parts[1]) >= 60) return null;
  let seconds = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isFinite(n) || n < 0) return null;
    seconds = seconds * 60 + n;
  }
  return Math.round(seconds * 1000) / 1000;
}

/**
 * Format seconds as a clock string. `millis` keeps 3 decimals for cue precision.
 * @param {number} seconds
 * @param {{millis?: boolean, padHours?: boolean}} [options]
 */
export function formatClock(seconds, options = {}) {
  const { millis = false, padHours = false } = options;
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const whole = Math.floor(safe);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const secs = whole % 60;
  const mm = hours > 0 || padHours ? String(minutes).padStart(2, '0') : String(minutes);
  const ss = String(secs).padStart(2, '0');
  let out = hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
  if (millis) {
    const fraction = Math.round((safe - whole) * 1000);
    out += `.${String(fraction).padStart(3, '0')}`;
  }
  return out;
}

/**
 * Human duration for lists ("4:05", "1:02:03").
 * @param {number} seconds
 */
export function formatDuration(seconds) {
  if (!Number.isFinite(seconds) || seconds <= 0) return '—';
  return formatClock(seconds);
}

/**
 * Parse free-form user input that may be a YouTube URL or a bare id.
 * @param {string} input
 * @returns {{ok: true, videoId: string, startAt: number|null, source: string} | {ok: false, error: string}}
 */
export function normalizeVideoInput(input) {
  const source = typeof input === 'string' ? input.trim() : '';
  if (!source) return { ok: false, error: 'Enter a YouTube link or video id.' };
  if (source.length > 2048) return { ok: false, error: 'That input is too long to be a YouTube link.' };

  const videoId = extractVideoId(source);
  if (!videoId) {
    return {
      ok: false,
      error: 'That is not a recognisable YouTube link. Supported: watch URLs, youtu.be, Shorts, live and embed links.',
    };
  }
  return { ok: true, videoId, startAt: extractStartOffset(source), source };
}

/**
 * Build the canonical watch URL for a video id.
 * @param {string} videoId
 * @param {number} [startAt]
 */
export function watchUrl(videoId, startAt) {
  const base = `https://www.youtube.com/watch?v=${videoId}`;
  return Number.isFinite(startAt) && startAt > 0 ? `${base}&t=${Math.floor(startAt)}s` : base;
}
