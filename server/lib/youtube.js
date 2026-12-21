import { config } from '../config.js';
import { createLogger } from './logger.js';
import { VIDEO_ID_PATTERN } from '../../shared/youtube.js';

const log = createLogger('youtube');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

/** @type {Map<string, {expires: number, value: any}>} */
const cache = new Map();

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) {
    cache.delete(key);
    return null;
  }
  return hit.value;
}

function cacheSet(key, value, ttlMs = config.youtube.cacheTtlMs) {
  if (cache.size > 500) {
    const now = Date.now();
    for (const [k, v] of cache) if (v.expires < now) cache.delete(k);
    if (cache.size > 500) cache.delete(cache.keys().next().value);
  }
  cache.set(key, { expires: Date.now() + ttlMs, value });
}

async function request(url, { as = 'json', timeout = config.youtube.requestTimeoutMs } = {}) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': UA,
      'Accept-Language': 'en-US,en;q=0.9',
      Accept: as === 'json' ? 'application/json' : 'text/html,application/xhtml+xml',
    },
    signal: AbortSignal.timeout(timeout),
    redirect: 'follow',
  });
  if (!response.ok) {
    const error = new Error(`Upstream responded ${response.status}`);
    error.status = response.status;
    throw error;
  }
  return as === 'json' ? response.json() : response.text();
}

/** ISO-8601 duration (PT1H2M3S) to seconds. */
export function isoDurationToSeconds(value) {
  if (typeof value !== 'string') return null;
  const match = value.match(/^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?$/);
  if (!match) return null;
  const [, d, h, m, s] = match;
  if (!d && !h && !m && !s) return null;
  return Number(d || 0) * 86400 + Number(h || 0) * 3600 + Number(m || 0) * 60 + Number(s || 0);
}

function parseCompactCount(text) {
  if (typeof text !== 'string') return null;
  const cleaned = text.replace(/,/g, '').trim();
  const match = cleaned.match(/([\d.]+)\s*([KMB])?/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return null;
  const scale = { k: 1e3, m: 1e6, b: 1e9 }[String(match[2] || '').toLowerCase()] || 1;
  return Math.round(value * scale);
}

async function oEmbedMeta(videoId) {
  const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
  const data = await request(url);
  return {
    videoId,
    title: data.title || '',
    author: data.author_name || '',
    authorUrl: data.author_url || '',
    thumbnail: data.thumbnail_url || `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
    durationSeconds: null,
    viewCount: null,
    publishedAt: null,
    source: 'youtube-oembed',
  };
}

async function dataApiMeta(videoIds) {
  const params = new URLSearchParams({
    part: 'snippet,contentDetails,statistics',
    id: videoIds.join(','),
    key: config.youtube.apiKey,
    maxResults: String(videoIds.length),
  });
  const data = await request(`https://www.googleapis.com/youtube/v3/videos?${params}`);
  const out = new Map();
  for (const item of data.items || []) {
    out.set(item.id, {
      videoId: item.id,
      title: item.snippet?.title || '',
      author: item.snippet?.channelTitle || '',
      authorUrl: item.snippet?.channelId ? `https://www.youtube.com/channel/${item.snippet.channelId}` : '',
      channelId: item.snippet?.channelId || '',
      thumbnail: item.snippet?.thumbnails?.high?.url || item.snippet?.thumbnails?.default?.url || '',
      durationSeconds: isoDurationToSeconds(item.contentDetails?.duration),
      viewCount: Number(item.statistics?.viewCount ?? NaN) || null,
      publishedAt: item.snippet?.publishedAt || null,
      source: 'youtube-data-api',
    });
  }
  return out;
}

/**
 * Public metadata for a set of video ids.
 * Uses the YouTube Data API when a key is configured, otherwise oEmbed.
 * Never throws for a single bad id: every id gets an entry.
 * @param {string[]} ids
 */
export async function getVideoMetadata(ids) {
  const unique = [...new Set(ids)].filter((id) => VIDEO_ID_PATTERN.test(id)).slice(0, 25);
  const result = {};
  const missing = [];
  for (const id of unique) {
    const cached = cacheGet(`meta:${id}`);
    if (cached) result[id] = cached;
    else missing.push(id);
  }

  if (missing.length) {
    if (config.youtube.apiKey) {
      try {
        const found = await dataApiMeta(missing);
        for (const id of missing) {
          if (found.has(id)) {
            result[id] = { ...found.get(id), fetchedAt: new Date().toISOString() };
            cacheSet(`meta:${id}`, result[id]);
          }
        }
      } catch (error) {
        log.warn('Data API metadata request failed, falling back to oEmbed', error.message);
      }
    }
    const stillMissing = missing.filter((id) => !result[id]);
    await Promise.all(
      stillMissing.map(async (id) => {
        try {
          const meta = await oEmbedMeta(id);
          result[id] = { ...meta, fetchedAt: new Date().toISOString() };
          cacheSet(`meta:${id}`, result[id]);
        } catch (error) {
          result[id] = {
            videoId: id,
            error:
              error.status === 404 || error.status === 401
                ? 'Video not found, private, or not embeddable.'
                : `Metadata lookup failed: ${error.message}`,
          };
        }
      }),
    );
  }
  for (const id of unique) if (!result[id]) result[id] = { videoId: id, error: 'Metadata unavailable.' };
  return result;
}

function extractInitialData(html) {
  const patterns = [/var ytInitialData\s*=\s*(\{[\s\S]*?\});\s*<\/script>/, /ytInitialData"?\s*[:=]\s*(\{[\s\S]*?\})\s*;\s*(?:<\/script>|window)/];
  for (const pattern of patterns) {
    const match = html.match(pattern);
    if (match) {
      try {
        return JSON.parse(match[1]);
      } catch {
        // keep trying other patterns
      }
    }
  }
  return null;
}

function collectRenderers(node, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) collectRenderers(item, out);
    return out;
  }
  for (const [key, value] of Object.entries(node)) {
    if ((key === 'videoRenderer' || key === 'reelItemRenderer') && value && typeof value === 'object') {
      const videoId = value.videoId;
      if (typeof videoId === 'string' && VIDEO_ID_PATTERN.test(videoId)) {
        const title =
          value.title?.runs?.[0]?.text || value.headline?.simpleText || value.title?.simpleText || '';
        const author =
          value.ownerText?.runs?.[0]?.text ||
          value.longBylineText?.runs?.[0]?.text ||
          value.shortBylineText?.runs?.[0]?.text ||
          '';
        out.push({
          videoId,
          title,
          author,
          durationLabel: value.lengthText?.simpleText || '',
          viewLabel: value.viewCountText?.simpleText || value.shortViewCountText?.simpleText || '',
          publishedLabel: value.publishedTimeText?.simpleText || '',
          thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
          kind: key === 'reelItemRenderer' ? 'short' : 'video',
        });
      }
    }
    collectRenderers(value, out);
  }
  return out;
}

/**
 * Search YouTube. Uses the Data API when configured, otherwise the public
 * results page, which is parsed for video renderers.
 * @param {string} query
 * @param {{limit?: number}} [options]
 */
export async function searchVideos(query, { limit = 12 } = {}) {
  const q = String(query || '').trim();
  if (!q) return { source: 'none', items: [], warning: 'Enter a search term.' };
  if (q.length > 120) return { source: 'none', items: [], warning: 'Search terms are limited to 120 characters.' };
  const key = `search:${q}:${limit}`;
  const cached = cacheGet(key);
  if (cached) return cached;

  let payload;
  if (config.youtube.apiKey) {
    try {
      const params = new URLSearchParams({
        part: 'snippet',
        type: 'video',
        maxResults: String(Math.min(25, Math.max(1, limit))),
        q,
        key: config.youtube.apiKey,
      });
      const data = await request(`https://www.googleapis.com/youtube/v3/search?${params}`);
      const ids = (data.items || []).map((item) => item.id?.videoId).filter(Boolean);
      const details = ids.length ? await dataApiMeta(ids) : new Map();
      payload = {
        source: 'youtube-data-api',
        items: ids.map((id) => {
          const d = details.get(id);
          return {
            videoId: id,
            title: d?.title || '',
            author: d?.author || '',
            durationLabel: d?.durationSeconds ? String(d.durationSeconds) : '',
            viewLabel: d?.viewCount ? `${d.viewCount}` : '',
            thumbnail: d?.thumbnail || `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
            kind: 'video',
          };
        }),
      };
      cacheSet(key, payload, 600_000);
      return payload;
    } catch (error) {
      log.warn('Data API search failed, falling back to the public results page', error.message);
    }
  }

  try {
    const html = await request(
      `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}&hl=en&gl=US&persist_hl=1`,
      { as: 'text', timeout: 12_000 },
    );
    const data = extractInitialData(html);
    if (!data) throw new Error('Could not read the results page layout.');
    const items = collectRenderers(data).slice(0, Math.max(1, limit));
    payload = {
      source: 'youtube-results-page',
      items,
      warning: items.length ? undefined : 'YouTube returned no results for that query.',
    };
  } catch (error) {
    log.warn('Public search failed', error.message);
    payload = {
      source: 'unavailable',
      items: [],
      warning: `Search is unavailable right now (${error.message}). You can still paste video links directly.`,
    };
  }
  if (payload.items?.length) cacheSet(key, payload, 600_000);
  return payload;
}

/**
 * Resolve a channel handle, channel URL or channel id to its uploads.
 * @param {string} input
 */
export async function getChannelUploads(input) {
  const raw = String(input || '').trim();
  if (!raw) throw Object.assign(new Error('Enter a channel handle, URL or id.'), { status: 400 });

  let channelId = null;
  if (/^UC[A-Za-z0-9_-]{22}$/.test(raw)) channelId = raw;

  let handle = null;
  if (!channelId) {
    if (raw.startsWith('@')) handle = raw;
    else if (/^https?:\/\//i.test(raw) || raw.includes('youtube.com')) {
      const url = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
      const parts = url.pathname.split('/').filter(Boolean);
      if (parts[0] === 'channel' && parts[1]) channelId = parts[1];
      else if (parts[0]?.startsWith('@')) handle = parts[0];
      else if (parts[0] === 'c' || parts[0] === 'user') handle = `@${parts[1]}`;
    } else {
      handle = `@${raw}`;
    }
  }

  if (!channelId && handle) {
    const html = await request(`https://www.youtube.com/${encodeURIComponent(handle).replace('%40', '@')}`, { as: 'text', timeout: 12_000 });
    const canonical = html.match(/<link rel="canonical" href="https:\/\/www\.youtube\.com\/channel\/(UC[A-Za-z0-9_-]{22})"/);
    const inline = html.match(/"channelId":"(UC[A-Za-z0-9_-]{22})"/);
    channelId = canonical?.[1] || inline?.[1] || null;
    if (!channelId) throw Object.assign(new Error(`Could not find a channel for "${raw}".`), { status: 404 });
  }
  if (!channelId) throw Object.assign(new Error('Could not understand that channel reference.'), { status: 400 });

  const cacheKey = `channel:${channelId}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const xml = await request(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { as: 'text', timeout: 12_000 });
  const channelTitle = xml.match(/<title>([^<]*)<\/title>/)?.[1] || '';
  const entries = xml.split('<entry>').slice(1);
  const videos = entries.map((entry) => {
    const videoId = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/)?.[1] || '';
    const title = entry.match(/<title>([^<]*)<\/title>/)?.[1] || '';
    const published = entry.match(/<published>([^<]+)<\/published>/)?.[1] || '';
    const views = Number(entry.match(/<media:statistics views="(\d+)"/)?.[1] ?? NaN);
    return {
      videoId,
      title: decodeXml(title),
      published,
      views: Number.isFinite(views) ? views : null,
      thumbnail: `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`,
    };
  }).filter((v) => VIDEO_ID_PATTERN.test(v.videoId));

  const payload = { channelId, channelTitle: decodeXml(channelTitle), source: 'youtube-rss-feed', videos };
  cacheSet(cacheKey, payload, 600_000);
  return payload;
}

function decodeXml(value) {
  return String(value)
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

export { parseCompactCount };
