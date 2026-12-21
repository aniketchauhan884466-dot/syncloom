/**
 * Session payload schema for shareable multi-view sessions.
 * Used by the browser before sharing and by the server before storing.
 */

import { VIDEO_ID_PATTERN } from './youtube.js';

export const SESSION_VERSION = 1;
export const MAX_VIDEOS = 16;
export const LAYOUTS = ['auto', '1', '2', '3', '4', '5', '6', '8', '9', '12', '16'];
export const PLAYBACK_RATES = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
export const MAX_TITLE = 120;
export const MAX_CUE_SECONDS = 86_400;
export const MAX_SESSION_SECONDS = 86_399;

const clampNumber = (value, min, max, fallback) => {
  const n = typeof value === 'string' ? Number(value) : value;
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
};

/**
 * Validate and normalise a shared session.
 * @param {unknown} raw
 * @returns {{ok: boolean, errors: string[], value: object|null}}
 */
export function validateSession(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Session data must be an object.'], value: null };
  }
  const input = /** @type {Record<string, any>} */ (raw);

  if (input.version !== undefined && input.version !== SESSION_VERSION) {
    errors.push(`Unsupported session version: ${String(input.version)}.`);
  }

  const videosIn = Array.isArray(input.videos) ? input.videos : null;
  if (!videosIn || videosIn.length === 0) {
    errors.push('A session needs at least one video.');
  } else if (videosIn.length > MAX_VIDEOS) {
    errors.push(`A session can hold at most ${MAX_VIDEOS} videos.`);
  }

  const videos = [];
  if (videosIn) {
    videosIn.forEach((entry, index) => {
      const label = `Video ${index + 1}`;
      if (!entry || typeof entry !== 'object') {
        errors.push(`${label}: entry must be an object.`);
        return;
      }
      const videoId = typeof entry.videoId === 'string' ? entry.videoId.trim() : '';
      if (!VIDEO_ID_PATTERN.test(videoId)) {
        errors.push(`${label}: "${videoId}" is not a valid YouTube video id.`);
        return;
      }
      videos.push({
        videoId,
        cue: Math.round(clampNumber(entry.cue, 0, MAX_CUE_SECONDS, 0) * 1000) / 1000,
        title: typeof entry.title === 'string' ? entry.title.slice(0, 200) : '',
        loop: Boolean(entry.loop),
        volume: Math.round(clampNumber(entry.volume, 0, 100, 100)),
        rate: PLAYBACK_RATES.includes(Number(entry.rate)) ? Number(entry.rate) : 1,
      });
    });
  }

  const layout = LAYOUTS.includes(String(input.layout)) ? String(input.layout) : 'auto';
  const sessionIn = input.session && typeof input.session === 'object' ? input.session : {};

  const value = {
    version: SESSION_VERSION,
    title: typeof input.title === 'string' ? input.title.trim().slice(0, MAX_TITLE) : '',
    layout,
    loopAll: Boolean(input.loopAll),
    sharedAudio: Boolean(input.sharedAudio),
    session: {
      durationSec: Math.round(clampNumber(sessionIn.durationSec, 0, MAX_SESSION_SECONDS, 0)),
      loop: Boolean(sessionIn.loop),
    },
    videos,
  };

  return { ok: errors.length === 0, errors, value: errors.length === 0 ? value : null };
}
