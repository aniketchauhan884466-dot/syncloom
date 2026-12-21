import fs from 'node:fs/promises';
import path from 'node:path';
import { config } from '../config.js';
import { atomicWrite } from './atomic.js';
import { createLogger } from './logger.js';
import { extractVideoId, VIDEO_ID_PATTERN } from '../../shared/youtube.js';
import { getVideoMetadata } from './youtube.js';
import { fetchViewStats } from './view-stats.js';

const log = createLogger('view-tracker');

const MAX_TRACKED = 25;
const MAX_SNAPSHOTS = 500;

function storeDir() {
  return path.join(config.dataDir, 'view-tracker');
}

function storeFile(videoId) {
  return path.join(storeDir(), `${videoId}.json`);
}

async function readEntry(videoId) {
  try {
    const raw = await fs.readFile(storeFile(videoId), 'utf8');
    return JSON.parse(raw);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

async function writeEntry(entry) {
  const snapshots = entry.snapshots.slice(-MAX_SNAPSHOTS);
  await atomicWrite(storeFile(entry.videoId), `${JSON.stringify({ ...entry, snapshots }, null, 2)}\n`);
}

function summarise(entry) {
  const snapshots = entry.snapshots;
  const first = snapshots[0] || null;
  const last = snapshots[snapshots.length - 1] || null;
  const previous = snapshots.length > 1 ? snapshots[snapshots.length - 2] : null;
  return {
    videoId: entry.videoId,
    title: entry.title || '',
    author: entry.author || '',
    addedAt: entry.addedAt,
    current: last ? last.views : null,
    firstViews: first ? first.views : null,
    lastViews: last ? last.views : null,
    changeSinceAdded: first && last ? last.views - first.views : null,
    changeSinceLast: previous && last ? last.views - previous.views : null,
    lastCheckedAt: last ? last.ts : null,
    snapshotCount: snapshots.length,
    source: last ? last.source : null,
    series: snapshots.map((item) => ({ ts: item.ts, views: item.views })),
  };
}

export async function listTracked() {
  let files;
  try {
    files = await fs.readdir(storeDir());
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  const entries = [];
  for (const file of files) {
    if (!file.endsWith('.json')) continue;
    const entry = await readEntry(file.replace(/\.json$/, ''));
    if (entry) entries.push(entry);
  }
  entries.sort((a, b) => String(a.addedAt).localeCompare(String(b.addedAt)));
  return entries.map(summarise);
}

export async function trackVideos(inputs) {
  const ids = [];
  const rejected = [];
  for (const input of inputs) {
    const id = extractVideoId(String(input || '').trim()) || (VIDEO_ID_PATTERN.test(String(input).trim()) ? String(input).trim() : null);
    if (!id) rejected.push({ input, error: 'Not a YouTube video link or id.' });
    else if (!ids.includes(id)) ids.push(id);
  }
  if (ids.length > MAX_TRACKED) {
    const error = new Error(`Track at most ${MAX_TRACKED} videos at a time.`);
    error.status = 400;
    throw error;
  }

  const added = [];
  const failed = [...rejected];
  for (const videoId of ids) {
    let entry = await readEntry(videoId);
    if (!entry) {
      const metadata = await getVideoMetadata([videoId]).catch(() => ({}));
      const meta = metadata[videoId] || {};
      entry = {
        videoId,
        title: meta.title || '',
        author: meta.author || '',
        addedAt: new Date().toISOString(),
        snapshots: [],
      };
    }
    try {
      const stats = await fetchViewStats(videoId);
      entry.snapshots.push({ ts: stats.fetchedAt, views: stats.views, source: stats.source });
      await writeEntry(entry);
      added.push(summarise(entry));
    } catch (error) {
      failed.push({ videoId, error: error.message });
      if (entry.snapshots.length) {
        await writeEntry(entry);
        added.push(summarise(entry));
      }
    }
  }
  return { items: added, failed };
}

export async function snapshotTracked(videoIds) {
  const entries = await listTracked();
  const wanted = Array.isArray(videoIds) && videoIds.length ? videoIds : entries.map((entry) => entry.videoId);
  const results = [];
  const failed = [];
  for (const videoId of wanted) {
    if (!VIDEO_ID_PATTERN.test(videoId)) {
      failed.push({ videoId, error: 'Not a valid video id.' });
      continue;
    }
    const entry = await readEntry(videoId);
    if (!entry) {
      failed.push({ videoId, error: 'This video is not tracked.' });
      continue;
    }
    try {
      const stats = await fetchViewStats(videoId);
      entry.snapshots.push({ ts: stats.fetchedAt, views: stats.views, source: stats.source });
      await writeEntry(entry);
      results.push(summarise(entry));
    } catch (error) {
      failed.push({ videoId, error: error.message });
      results.push(summarise(entry));
    }
  }
  log.info(`Snapshot taken for ${results.length} video(s), ${failed.length} failure(s)`);
  return { items: results, failed };
}

export async function untrack(videoId) {
  if (!VIDEO_ID_PATTERN.test(videoId)) {
    const error = new Error('Not a valid video id.');
    error.status = 400;
    throw error;
  }
  try {
    await fs.unlink(storeFile(videoId));
    return true;
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
}
