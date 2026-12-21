import express from 'express';
import { config } from '../config.js';
import { createRateLimiter } from '../lib/security.js';
import { createShare, getShare } from '../lib/shares.js';
import { getChannelUploads, getVideoMetadata, searchVideos } from '../lib/youtube.js';
import { VIDEO_ID_PATTERN } from '../../shared/youtube.js';
import { validateSession } from '../../shared/session.js';

export function apiRoutes() {
  const router = express.Router();
  const youtubeLimit = createRateLimiter({ ...config.rateLimit, max: config.rateLimit.youtube, name: 'youtube' });
  const shareLimit = createRateLimiter({ ...config.rateLimit, max: config.rateLimit.share, name: 'share' });

  router.get('/health', (req, res) => {
    res.json({ ok: true, uptimeSeconds: Math.round(process.uptime()), youtubeApiKey: Boolean(config.youtube.apiKey) });
  });

  router.get('/youtube/metadata', youtubeLimit, async (req, res, next) => {
    try {
      const ids = String(req.query.ids || '')
        .split(',')
        .map((id) => id.trim())
        .filter(Boolean);
      if (!ids.length) {
        res.status(400).json({ ok: false, error: 'missing_ids', message: 'Pass one or more video ids in ?ids=' });
        return;
      }
      if (ids.some((id) => !VIDEO_ID_PATTERN.test(id))) {
        res.status(400).json({ ok: false, error: 'invalid_ids', message: 'Every id must be an 11-character YouTube video id.' });
        return;
      }
      const metadata = await getVideoMetadata(ids.slice(0, 25));
      res.json({ ok: true, source: config.youtube.apiKey ? 'youtube-data-api' : 'youtube-oembed', metadata });
    } catch (error) {
      next(error);
    }
  });

  router.get('/youtube/search', youtubeLimit, async (req, res, next) => {
    try {
      const query = String(req.query.q || '');
      const limit = Math.min(25, Math.max(1, Number(req.query.limit) || 12));
      const result = await searchVideos(query, { limit });
      res.json({ ok: true, ...result });
    } catch (error) {
      next(error);
    }
  });

  router.get('/youtube/channel', youtubeLimit, async (req, res, next) => {
    try {
      const channel = await getChannelUploads(String(req.query.q || ''));
      res.json({ ok: true, ...channel });
    } catch (error) {
      if (error.status === 400 || error.status === 404) {
        res.status(error.status).json({ ok: false, error: 'channel_lookup_failed', message: error.message });
        return;
      }
      next(error);
    }
  });

  router.post('/share', shareLimit, async (req, res, next) => {
    try {
      const size = Buffer.byteLength(JSON.stringify(req.body ?? {}), 'utf8');
      if (size > config.maxShareBytes) {
        res.status(413).json({ ok: false, error: 'payload_too_large', message: 'That session is too large to share.' });
        return;
      }
      const result = await createShare(req.body);
      if (!result.ok) {
        res.status(400).json({ ok: false, error: 'invalid_session', errors: result.errors });
        return;
      }
      // `code` carries the session inside the link, so it survives restarts and
      // works on hosts without persistent storage.
      res.status(201).json({
        ok: true,
        id: result.id,
        url: `${config.publicBaseUrl}/multi-view#s=${result.code}`,
        idUrl: `${config.publicBaseUrl}/multi-view?s=${result.id}`,
        code: result.code,
        session: result.session,
      });
    } catch (error) {
      next(error);
    }
  });

  router.get('/share/:id', shareLimit, async (req, res, next) => {
    try {
      const record = await getShare(req.params.id);
      if (!record) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'That shared session does not exist or has expired.' });
        return;
      }
      const validation = validateSession(record.session);
      if (!validation.ok) {
        res.status(422).json({ ok: false, error: 'invalid_session', errors: validation.errors });
        return;
      }
      res.json({ ok: true, id: record.id, createdAt: record.createdAt, session: validation.value });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
