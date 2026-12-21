import express from 'express';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { config, paths } from '../config.js';
import { createRateLimiter } from '../lib/security.js';
import { createLogger } from '../lib/logger.js';

const log = createLogger('contact');

const TOPICS = new Set(['bug', 'feature', 'sync', 'testing', 'privacy', 'legal', 'other']);
const EMAIL = /^[^\s@]+@[^\s@]+\.[A-Za-z]{2,}$/;

export function contactRoutes() {
  const router = express.Router();
  const limit = createRateLimiter({ ...config.rateLimit, max: config.rateLimit.contact, name: 'contact' });

  router.post('/contact', limit, async (req, res, next) => {
    try {
      const body = req.body || {};
      const errors = {};
      const name = String(body.name || '').trim();
      const email = String(body.email || '').trim();
      const topic = String(body.topic || 'other').trim();
      const message = String(body.message || '').trim();
      const honeypot = String(body.website || '').trim();
      const consent = body.consent === true || body.consent === 'on' || body.consent === 'true';

      if (name.length < 2 || name.length > 80) errors.name = 'Enter your name (2–80 characters).';
      if (!EMAIL.test(email) || email.length > 160) errors.email = 'Enter a valid email address.';
      if (!TOPICS.has(topic)) errors.topic = 'Choose one of the listed topics.';
      if (message.length < 20) errors.message = 'Describe your request in at least 20 characters.';
      if (message.length > 4000) errors.message = 'Keep the message under 4000 characters.';
      if (!consent) errors.consent = 'Please confirm that we may store your message to answer it.';

      if (Object.keys(errors).length) {
        res.status(400).json({ ok: false, error: 'validation_failed', errors });
        return;
      }

      // Honeypot: silently accept but do not store obvious bot submissions.
      if (honeypot) {
        res.status(202).json({ ok: true, stored: false, forwarded: false, message: 'Thank you, your message was received.' });
        return;
      }

      const ipHash = createHash('sha256')
        .update(`${req.ip || 'unknown'}:${config.siteName}`)
        .digest('hex')
        .slice(0, 16);
      const record = {
        receivedAt: new Date().toISOString(),
        name,
        email,
        topic,
        message,
        ipHash,
      };
      await fs.mkdir(paths.contact, { recursive: true });
      await fs.appendFile(path.join(paths.contact, `${record.receivedAt.slice(0, 10)}.jsonl`), `${JSON.stringify(record)}\n`, 'utf8');

      let forwarded = false;
      if (config.contactWebhookUrl) {
        try {
          const response = await fetch(config.contactWebhookUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...record, ipHash: undefined, source: config.siteName }),
            signal: AbortSignal.timeout(8000),
          });
          forwarded = response.ok;
          if (!response.ok) log.warn('Contact webhook rejected the message', response.status);
        } catch (error) {
          log.warn('Contact webhook delivery failed', error.message);
        }
      }

      log.info(`Stored contact message (${topic}) from ${email}`);
      res.status(201).json({
        ok: true,
        stored: true,
        forwarded,
        message: forwarded
          ? 'Your message was stored and forwarded to the maintainers.'
          : 'Your message was stored on this server. No forwarding webhook is configured, so it will be read locally.',
      });
    } catch (error) {
      next(error);
    }
  });

  return router;
}
