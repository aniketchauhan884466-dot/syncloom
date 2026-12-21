import express from 'express';
import compression from 'compression';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { config, paths, ROOT_DIR } from './config.js';
import { createLogger } from './lib/logger.js';
import { buildProjectArchive } from './lib/project-archive.js';
import { RunManager } from './testing/engine.js';
import { HttpRunManager } from './testing/http-engine.js';
import { apiRoutes } from './routes/api.js';
import { contactRoutes } from './routes/contact.js';
import { pageRoutes } from './routes/pages.js';
import { seoRoutes } from './routes/seo.js';
import { testingRoutes } from './routes/testing.js';
import { viewTrackerRoutes } from './routes/view-tracker.js';

const log = createLogger('http');

function securityHeaders(req, res, next) {
  const nonce = randomBytes(16).toString('base64');
  res.locals.nonce = nonce;
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      `script-src 'self' 'nonce-${nonce}' https://www.youtube.com https://s.ytimg.com`,
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: https://i.ytimg.com https://img.youtube.com https://www.youtube.com",
      'frame-src https://www.youtube.com https://www.youtube-nocookie.com',
      "connect-src 'self' https://www.youtube.com",
      "font-src 'self'",
      "media-src 'self' https://www.youtube.com blob:",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join('; '),
  );
  if (config.env === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  }
  next();
}

/**
 * Build the Express application. Exported separately so tests can start it on
 * an ephemeral port without the CLI bootstrap in index.js.
 */
export function defaultManager() {
  return config.serverless ? new HttpRunManager() : new RunManager();
}

export async function createApp({ manager = defaultManager() } = {}) {
  await manager.init();

  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', 1);

  app.set('view engine', 'ejs');
  app.set('views', paths.views);
  app.locals.site = {
    name: config.siteName,
    baseUrl: config.publicBaseUrl,
    contactEmail: config.contactToEmail,
    adsense: config.adsense,
  };

  app.use(securityHeaders);
  app.use(compression());
  app.use(express.json({ limit: '64kb' }));
  app.use(express.urlencoded({ extended: false, limit: '64kb' }));

  app.use(
    express.static(paths.public, {
      maxAge: config.env === 'production' ? '7d' : 0,
      etag: true,
      setHeaders: (res, filePath) => {
        if (filePath.endsWith('.woff2')) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    }),
  );
  app.use(
    '/shared',
    express.static(paths.shared, {
      maxAge: config.env === 'production' ? '1h' : 0,
      setHeaders: (res) => res.setHeader('Content-Type', 'text/javascript; charset=utf-8'),
    }),
  );

  app.use(seoRoutes());

  let archiveCache = null;
  app.get('/download/project.zip', async (req, res, next) => {
    try {
      if (!archiveCache || Date.now() - archiveCache.at > 600000) {
        archiveCache = { at: Date.now(), ...(await buildProjectArchive(ROOT_DIR)) };
      }
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${archiveCache.filename}"`);
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Archive-Files', String(archiveCache.entries.length));
      res.send(archiveCache.buffer);
    } catch (error) {
      if (config.sourceUrl) {
        res.redirect(302, config.sourceUrl);
        return;
      }
      res.status(503).json({
        ok: false,
        error: 'archive_unavailable',
        message:
          'This host does not ship the repository files, so the source ZIP cannot be built here. Run the project locally or from Docker to download it, or set SOURCE_URL to a hosted copy.',
      });
    }
  });

  app.use('/api', apiRoutes());
  app.use('/api/testing', testingRoutes(manager));
  app.use('/api/view-tracker', viewTrackerRoutes());
  app.use('/api', contactRoutes());

  app.use((req, res, next) => {
    const started = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/api/')) {
        log.info(`${req.method} ${req.originalUrl} ${res.statusCode} ${Date.now() - started}ms`);
      }
    });
    next();
  });

  app.use(pageRoutes());

  // eslint-disable-next-line no-unused-vars
  app.use((error, req, res, next) => {
    const status = error.status || error.statusCode || 500;
    if (status >= 500) log.error(`${req.method} ${req.originalUrl} failed: ${error.message}`, error.stack?.split('\n')[1]?.trim());
    if (req.path.startsWith('/api/')) {
      res.status(status).json({
        ok: false,
        error: status >= 500 ? 'internal_error' : 'request_failed',
        message: status >= 500 ? 'The server could not complete that request.' : error.message,
      });
      return;
    }
    res.status(status).type('text/plain').send(status >= 500 ? 'Internal server error.' : error.message);
  });

  return { app, manager };
}
