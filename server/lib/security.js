import dns from 'node:dns/promises';
import net from 'node:net';
import { config } from '../config.js';

/** @param {string} address */
export function isPrivateAddress(address) {
  if (net.isIPv4(address)) {
    const parts = address.split('.').map(Number);
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // carrier-grade NAT
    if (a === 192 && b === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a >= 224) return true; // multicast + reserved + broadcast
    return false;
  }
  if (net.isIPv6(address)) {
    const value = address.toLowerCase();
    if (value === '::1' || value === '::') return true;
    if (value.startsWith('fe80') || value.startsWith('fc') || value.startsWith('fd')) return true;
    const mapped = value.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]);
    if (value.startsWith('::ffff:')) return true;
    return false;
  }
  return true;
}

/**
 * Reject targets that resolve to private infrastructure. This is a pre-flight
 * check only: a hostname can re-resolve between this check and Chromium's own
 * DNS lookup, so it is a safety net for honest users, not a sandbox boundary.
 * @param {string} rawUrl
 * @returns {Promise<{ok: boolean, reason?: string}>}
 */
export async function assertPublicTarget(rawUrl) {
  if (config.testing.allowPrivateTargets) return { ok: true };
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'Not a valid URL.' };
  }
  const host = url.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return { ok: false, reason: `"${host}" is a local hostname. Set ALLOW_PRIVATE_TARGETS=1 to test your own machine.` };
  }
  if (net.isIP(host)) {
    return isPrivateAddress(host)
      ? { ok: false, reason: `"${host}" is a private or reserved address. Set ALLOW_PRIVATE_TARGETS=1 to allow it.` }
      : { ok: true };
  }
  let records;
  try {
    records = await dns.lookup(host, { all: true, verbatim: true });
  } catch (error) {
    return { ok: false, reason: `DNS lookup for "${host}" failed: ${error.code || error.message}.` };
  }
  if (!records.length) return { ok: false, reason: `"${host}" did not resolve to any address.` };
  const blocked = records.find((record) => isPrivateAddress(record.address));
  if (blocked) {
    return { ok: false, reason: `"${host}" resolves to the private address ${blocked.address}. Set ALLOW_PRIVATE_TARGETS=1 to allow it.` };
  }
  return { ok: true };
}

/**
 * Third-party platforms whose terms forbid automated traffic and whose view or
 * engagement counters are validated server-side. The lab is for sites you own or
 * are authorised to test, so these hosts are refused for every automated mode
 * instead of producing a "success" that means nothing.
 */
const AUTOMATION_BLOCKED_HOSTS = [
  'youtube.com',
  'youtu.be',
  'm.youtube.com',
  'music.youtube.com',
  'youtube-nocookie.com',
  'tiktok.com',
  'instagram.com',
  'facebook.com',
  'fb.watch',
  'twitch.tv',
  'vimeo.com',
  'dailymotion.com',
  'x.com',
  'twitter.com',
  'spotify.com',
  'soundcloud.com',
];

/**
 * Refuse automation targets on third-party media platforms.
 * @param {string} rawUrl
 * @returns {{ok: boolean, reason?: string}}
 */
export function assertAutomationTarget(rawUrl) {
  let host;
  try {
    host = new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return { ok: false, reason: 'Not a valid URL.' };
  }
  const blocked = AUTOMATION_BLOCKED_HOSTS.find((entry) => host === entry || host.endsWith(`.${entry}`));
  if (!blocked) return { ok: true };
  return {
    ok: false,
    reason:
      `"${host}" is a third-party platform that forbids automated traffic, and its view counters are validated on the platform side. ` +
      'This lab only runs against sites you own or are authorised to test. ' +
      'To watch several videos at once, use the Multi View player — it plays through the official embedded player with your own clicks.',
  };
}

/**
 * Fixed-window rate limiter.
 * @param {{windowMs: number, max: number, name: string}} options
 */
export function createRateLimiter({ windowMs, max, name }) {
  /** @type {Map<string, {count: number, resetAt: number}>} */
  const buckets = new Map();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [key, bucket] of buckets) if (bucket.resetAt <= now) buckets.delete(key);
  }, Math.max(windowMs, 10_000));
  timer.unref?.();

  return function rateLimit(req, res, next) {
    const key = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + windowMs };
      buckets.set(key, bucket);
    }
    bucket.count += 1;
    const remaining = Math.max(0, max - bucket.count);
    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Policy', name);
    if (bucket.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((bucket.resetAt - now) / 1000)));
      res.status(429).json({
        ok: false,
        error: 'rate_limited',
        message: `Too many requests. Try again in ${Math.ceil((bucket.resetAt - now) / 1000)} seconds.`,
      });
      return;
    }
    next();
  };
}
