import { config } from '../config.js';
import { createLogger } from './logger.js';
import { VIDEO_ID_PATTERN } from '../../shared/youtube.js';

const log = createLogger('view-stats');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/**
 * Read the public view counter out of a watch page.
 * YouTube renders the exact number in ytInitialPlayerResponse and, for some
 * clients, a formatted label in the initial data. Exact numbers win.
 */
export function parsePublicViewCount(html) {
  if (typeof html !== 'string' || !html) return null;
  const exact = [
    /"viewCount"\s*:\s*"(\d+)"/,
    /itemprop="interactionCount"\s+content="(\d+)"/,
    /"viewCount"\s*:\s*\{\s*"simpleText"\s*:\s*"([\d,]+)\s+views?"/,
  ];
  for (const pattern of exact) {
    const match = html.match(pattern);
    if (match) {
      const value = Number(match[1].replace(/,/g, ''));
      if (Number.isFinite(value)) return value;
    }
  }
  const compact = html.match(/"shortViewCount"\s*:\s*\{\s*"simpleText"\s*:\s*"([\d.,]+)\s*([KMB]?)\s+views?"/i);
  if (compact) {
    const scale = { '': 1, k: 1e3, m: 1e6, b: 1e9 }[compact[2].toLowerCase()];
    const value = Number(compact[1].replace(/,/g, ''));
    if (Number.isFinite(value)) return Math.round(value * scale);
  }
  return null;
}

async function fetchText(url, timeout = config.youtube.requestTimeoutMs) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': UA,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept: 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(timeout),
    redirect: 'follow',
  });
  if (!response.ok) {
    const error = new Error(`YouTube responded ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return response.text();
}

/**
 * Current public view count for one video.
 * Uses the Data API when a key is configured (exact and stable), otherwise the
 * public watch page. Returns { views, source, fetchedAt } or throws.
 */
export async function fetchViewStats(videoId) {
  if (!VIDEO_ID_PATTERN.test(videoId)) {
    const error = new Error('Not a valid YouTube video id.');
    error.status = 400;
    throw error;
  }

  if (config.youtube.apiKey) {
    const params = new URLSearchParams({ part: 'statistics', id: videoId, key: config.youtube.apiKey });
    const response = await fetch(`https://www.googleapis.com/youtube/v3/videos?${params}`, {
      signal: AbortSignal.timeout(config.youtube.requestTimeoutMs),
    });
    if (!response.ok) {
      const error = new Error(`Data API responded ${response.status}`);
      error.status = response.status;
      throw error;
    }
    const data = await response.json();
    const views = Number(data.items?.[0]?.statistics?.viewCount);
    if (!Number.isFinite(views)) {
      const error = new Error('The Data API returned no statistics for this video (private, deleted or region blocked).');
      error.status = 404;
      throw error;
    }
    return { videoId, views, source: 'youtube-data-api', fetchedAt: new Date().toISOString() };
  }

  try {
    const html = await fetchText(`https://www.youtube.com/watch?v=${videoId}&hl=en&gl=US`);
    const views = parsePublicViewCount(html);
    if (views === null) {
      const error = new Error('The watch page loaded but no public view counter was present (age-restricted, private or consent-gated).');
      error.status = 404;
      throw error;
    }
    return { videoId, views, source: 'youtube-watch-page', fetchedAt: new Date().toISOString() };
  } catch (error) {
    log.warn(`View count lookup failed for ${videoId}: ${error.message}`);
    throw error;
  }
}
