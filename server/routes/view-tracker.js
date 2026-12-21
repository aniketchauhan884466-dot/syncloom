import express from 'express';
import { config } from '../config.js';
import { createRateLimiter } from '../lib/security.js';
import { listTracked, snapshotTracked, trackVideos, untrack } from '../lib/view-tracker.js';

export function viewTrackerRoutes() {
  const router = express.Router();
  const limit = createRateLimiter({ ...config.rateLimit, max: config.rateLimit.youtube, name: 'view-tracker' });

  router.get('/', async (req, res, next) => {
    try {
      res.json({ ok: true, source: config.youtube.apiKey ? 'youtube-data-api' : 'youtube-watch-page', items: await listTracked() });
    } catch (error) {
      next(error);
    }
  });

  router.post('/', limit, async (req, res, next) => {
    try {
      const body = req.body || {};
      const inputs = Array.isArray(body.urls) ? body.urls : String(body.urls || '').split(/[\s,]+/);
      const cleaned = inputs.map((item) => String(item).trim()).filter(Boolean);
      if (!cleaned.length) {
        res.status(400).json({ ok: false, error: 'missing_urls', message: 'Add at least one YouTube link or video id.' });
        return;
      }
      if (cleaned.length > 10) {
        res.status(400).json({ ok: false, error: 'too_many_urls', message: 'Add up to 10 videos per request.' });
        return;
      }
      const result = await trackVideos(cleaned);
      if (!result.items.length) {
        res.status(422).json({
          ok: false,
          error: 'nothing_tracked',
          message: 'None of the links could be tracked. Check the ids and that the videos are public.',
          failed: result.failed,
        });
        return;
      }
      res.status(201).json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.post('/snapshot', limit, async (req, res, next) => {
    try {
      const videoIds = Array.isArray(req.body?.videoIds) ? req.body.videoIds.map(String) : undefined;
      res.json({ ok: true, ...(await snapshotTracked(videoIds)) });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/:videoId', limit, async (req, res, next) => {
    try {
      const removed = await untrack(req.params.videoId);
      if (!removed) {
        res.status(404).json({ ok: false, error: 'not_tracked', message: 'That video is not in the tracker.' });
        return;
      }
      res.json({ ok: true, removed: req.params.videoId });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
