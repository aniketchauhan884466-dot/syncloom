/**
 * Self-contained share payloads.
 *
 * A share link carries the whole session inside the URL, so it keeps working on
 * hosts with no writable or persistent disk (Vercel, Netlify, Cloudflare Pages)
 * and needs no database. The payload is validated on the way out and on the way
 * in with the same rules the editor uses.
 */
import { validateSession } from './session.js';

const PREFIX = 'v1.';

function toBase64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  const base64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text) {
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/');
  if (typeof atob === 'function') {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }
  return new Uint8Array(Buffer.from(base64, 'base64'));
}

const encoder = new TextEncoder();
const decoder = new TextDecoder();

/**
 * Encode a session into a compact URL-safe string.
 * @param {object} session validated session
 * @returns {string}
 */
export function encodeShare(session) {
  const compact = {
    v: session.version,
    t: session.title,
    l: session.layout,
    a: session.loopAll ? 1 : 0,
    g: session.sharedAudio ? 1 : 0,
    s: session.session,
    vids: session.videos.map((video) => ({
      i: video.videoId,
      c: video.cue,
      u: video.volume,
      r: video.rate,
      l: video.loop ? 1 : 0,
    })),
  };
  return PREFIX + toBase64Url(encoder.encode(JSON.stringify(compact)));
}

/**
 * Decode a share string back into a normalised session.
 * @param {string} code
 * @returns {{ok: true, session: object} | {ok: false, errors: string[]}}
 */
export function decodeShare(code) {
  const raw = String(code || '').trim();
  if (!raw) return { ok: false, errors: ['The share link is empty.'] };
  if (!raw.startsWith(PREFIX)) {
    return { ok: false, errors: ['This share link was made by a different version of SyncLoom.'] };
  }

  let parsed;
  try {
    parsed = JSON.parse(decoder.decode(fromBase64Url(raw.slice(PREFIX.length))));
  } catch {
    return { ok: false, errors: ['The share link is damaged. Ask the sender for a new one.'] };
  }
  if (!parsed || typeof parsed !== 'object') {
    return { ok: false, errors: ['The share link does not contain a session.'] };
  }

  const candidate = {
    version: parsed.v,
    title: parsed.t,
    layout: parsed.l,
    loopAll: Boolean(parsed.a),
    sharedAudio: Boolean(parsed.g),
    session: parsed.s,
    videos: Array.isArray(parsed.vids)
      ? parsed.vids.map((video) => ({
          videoId: video?.i,
          cue: video?.c,
          volume: video?.u,
          rate: video?.r,
          loop: Boolean(video?.l),
        }))
      : [],
  };

  const validation = validateSession(candidate);
  if (!validation.ok) return { ok: false, errors: validation.errors };
  return { ok: true, session: validation.value };
}

/** Build the URL a recipient opens. */
export function shareUrl(baseUrl, session) {
  return `${baseUrl.replace(/\/+$/, '')}/multi-view#s=${encodeShare(session)}`;
}
