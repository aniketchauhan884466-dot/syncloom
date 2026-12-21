import express from 'express';
import { config } from '../config.js';
import { createRateLimiter } from '../lib/security.js';
import { createZip } from '../lib/zip.js';
import { DEFAULTS, FIELD_META, LIMITS, MODES, RESOURCE_TYPES } from '../../shared/testing-config.js';
import { ValidationError, systemStats } from '../testing/engine.js';
import { validateRunConfig } from '../testing/validator.js';

function sseSend(res, event, data) {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

export function testingRoutes(manager) {
  const router = express.Router();
  const runLimit = createRateLimiter({ ...config.rateLimit, max: config.rateLimit.testing, name: 'testing' });

  router.get('/schema', (req, res) => {
    res.json({
      ok: true,
      modes: MODES,
      fields: FIELD_META,
      defaults: DEFAULTS,
      limits: LIMITS,
      resourceTypes: RESOURCE_TYPES,
      allowPrivateTargets: config.testing.allowPrivateTargets,
      allowHeaded: config.testing.allowHeaded,
      maxConcurrentRuns: config.testing.maxConcurrentRuns,
      engine: manager.engine || 'browser',
      supportsVideoMode: manager.supportsVideoMode !== false,
      platform: config.platform,
      storage: config.storage,
    });
  });

  router.post('/validate', async (req, res, next) => {
    try {
      const result = await validateRunConfig(req.body);
      res.json({ ok: result.ok, errors: result.errors, warnings: result.warnings, config: result.config });
    } catch (error) {
      next(error);
    }
  });

  router.post('/runs', runLimit, async (req, res, next) => {
    try {
      if (req.body?.authorised !== true) {
        res.status(400).json({
          ok: false,
          error: 'validation_failed',
          errors: { authorised: 'Confirm that you own these sites or have written permission to test them.' },
          warnings: [],
          message: 'Configuration validation failed.',
        });
        return;
      }
      const run = await manager.create(req.body);
      res.status(201).json({ ok: true, run: run.publicState() });
    } catch (error) {
      if (error instanceof ValidationError) {
        res.status(400).json({ ok: false, error: 'validation_failed', errors: error.errors, warnings: error.warnings, message: error.message });
        return;
      }
      if (error.status === 429) {
        res.status(429).json({ ok: false, error: 'too_many_runs', message: error.message });
        return;
      }
      next(error);
    }
  });

  router.get('/runs', (req, res) => {
    res.json({ ok: true, runs: manager.list(), active: manager.active, maxConcurrentRuns: config.testing.maxConcurrentRuns });
  });

  router.get('/runs/:id', async (req, res, next) => {
    try {
      const live = manager.get(req.params.id);
      if (live) {
        res.json({ ok: true, run: live.publicState(), live: true });
        return;
      }
      const report = await manager.getReport(req.params.id);
      if (!report) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'No run with that id.' });
        return;
      }
      res.json({ ok: true, run: report.summary, results: report.results.slice(-200), live: false });
    } catch (error) {
      next(error);
    }
  });

  router.get('/runs/:id/stream', async (req, res, next) => {
    try {
      const run = manager.get(req.params.id);
      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      res.write('retry: 3000\n\n');

      if (!run) {
        const report = await manager.getReport(req.params.id);
        if (!report) {
          sseSend(res, 'error', { message: 'No run with that id.' });
          res.end();
          return;
        }
        sseSend(res, 'state', report.summary);
        sseSend(res, 'done', report.summary);
        res.end();
        return;
      }

      let pending = null;
      let lastSent = 0;
      const flush = () => {
        pending = null;
        lastSent = Date.now();
        sseSend(res, 'state', run.publicState());
      };
      const onUpdate = () => {
        if (pending) return;
        const wait = Math.max(0, 350 - (Date.now() - lastSent));
        pending = setTimeout(flush, wait);
        pending.unref?.();
      };
      const onLog = (entry) => sseSend(res, 'log', entry);
      const onDone = () => {
        if (pending) clearTimeout(pending);
        sseSend(res, 'state', run.publicState());
        sseSend(res, 'done', run.publicState());
        cleanup();
        res.end();
      };
      const heartbeat = setInterval(() => {
        res.write(`: heartbeat ${Date.now()}\n\n`);
      }, 15_000);
      heartbeat.unref?.();

      function cleanup() {
        clearInterval(heartbeat);
        if (pending) clearTimeout(pending);
        run.off('update', onUpdate);
        run.off('log', onLog);
        run.off('done', onDone);
      }

      run.on('update', onUpdate);
      run.on('log', onLog);
      run.on('done', onDone);
      req.on('close', cleanup);
      flush();
    } catch (error) {
      next(error);
    }
  });

  router.post('/runs/:id/stop', async (req, res, next) => {
    try {
      const stopped = await manager.stop(req.params.id, { force: req.query.force === '1' });
      if (!stopped) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'No live run with that id.' });
        return;
      }
      res.json({ ok: true, message: 'Stop requested. In-flight work is finishing before the browser closes.' });
    } catch (error) {
      next(error);
    }
  });

  router.delete('/runs/:id', async (req, res, next) => {
    try {
      const removed = await manager.remove(req.params.id);
      if (!removed) {
        res.status(409).json({ ok: false, error: 'run_active', message: 'Stop the run before deleting it.' });
        return;
      }
      res.json({ ok: true });
    } catch (error) {
      next(error);
    }
  });

  router.get('/runs/:id/report', async (req, res, next) => {
    try {
      const report = await manager.getReport(req.params.id);
      if (!report) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'No run with that id.' });
        return;
      }
      const format = String(req.query.format || 'json');
      if (format === 'jsonl') {
        const body = report.results.map((r) => JSON.stringify(r)).join('\n') + (report.results.length ? '\n' : '');
        res.attachment(`${report.summary.id}-views.jsonl`).type('application/x-ndjson').send(body);
        return;
      }
      if (format === 'log') {
        const buffer = await manager.readArtifact(report.summary.id, 'log.txt');
        const text = buffer ? buffer.toString('utf8') : 'No log file was written for this run.\n';
        res.attachment(`${report.summary.id}-log.txt`).type('text/plain').send(text);
        return;
      }
      res.attachment(`${report.summary.id}-summary.json`).type('application/json').send(JSON.stringify(report.summary, null, 2));
    } catch (error) {
      next(error);
    }
  });

  router.get('/runs/:id/download.zip', async (req, res, next) => {
    try {
      const id = req.params.id;
      if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) {
        res.status(400).json({ ok: false, error: 'invalid_id', message: 'Invalid run id.' });
        return;
      }
      const report = await manager.getReport(id);
      if (!report) {
        res.status(404).json({ ok: false, error: 'not_found', message: 'No run with that id.' });
        return;
      }
      const entries = [];
      const files = ['summary.json', 'config.json', 'views.jsonl', 'log.txt'];
      for (const file of files) {
        const content = await manager.readArtifact(id, file);
        if (content) entries.push({ name: `${id}/${file}`, data: content });
      }
      const readme = [
        `SyncLoom run ${id}`,
        '',
        `Mode: ${report.summary.mode}`,
        `Status: ${report.summary.status} (${report.summary.stopReason})`,
        `Attempted: ${report.summary.attemptedTests}, succeeded: ${report.summary.successCount}, failed: ${report.summary.failedCount}`,
        '',
        'summary.json  — aggregate result and configuration',
        'views.jsonl   — one JSON object per attempted test',
        'config.json   — the exact validated configuration used',
        'log.txt       — chronological engine log',
      ].join('\n');
      entries.push({ name: `${id}/README.txt`, data: readme });
      const zip = createZip(entries);
      res
        .attachment(`${id}-report.zip`)
        .type('application/zip')
        .send(zip);
    } catch (error) {
      next(error);
    }
  });

  router.get('/system', (req, res) => {
    res.json({ ok: true, ...systemStats(), activeRuns: manager.active });
  });

  return router;
}
