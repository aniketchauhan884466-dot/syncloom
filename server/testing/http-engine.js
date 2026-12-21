/**
 * HTTP testing engine for serverless hosts.
 *
 * Vercel, Netlify and Cloudflare run code in short-lived sandboxes: no Chromium
 * binary and no persistent disk. This engine keeps the same manager contract as
 * the Playwright engine but measures HTTP responses instead of rendering, and
 * keeps reports in memory for the life of the invocation.
 *
 * It verifies reachability, status codes, redirect chains, TTFB, latency,
 * response size, page titles, presence of a <video> element in the markup, and
 * throughput under concurrency. It cannot verify playback, which needs a real
 * browser, so video mode is rejected with an explanation rather than faked.
 */
import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';
import { config } from '../config.js';
import { createLogger } from '../lib/logger.js';
import { ValidationError } from './engine.js';
import { validateRunConfig } from './validator.js';

const log = createLogger('lab-http');
const MAX_BODY_BYTES = 2 * 1024 * 1024;
const MAX_RESULTS_IN_MEMORY = 2000;
const USER_AGENT =
  'Mozilla/5.0 (compatible; SyncLoom-Lab/1.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function extractTitle(html) {
  const match = html.match(/<title[^>]*>([\s\S]{0,300}?)<\/title>/i);
  if (!match) return null;
  return match[1].replace(/\s+/g, ' ').trim() || null;
}

function extractLinks(html, baseUrl) {
  const links = new Set();
  const regex = /<a\b[^>]*href\s*=\s*["']([^"'#][^"']*)["']/gi;
  let match;
  while ((match = regex.exec(html))) {
    try {
      const url = new URL(match[1], baseUrl);
      if (url.protocol === 'http:' || url.protocol === 'https:') links.add(url.toString());
    } catch {
      // ignore malformed hrefs
    }
  }
  return [...links];
}

class HttpTestRun extends EventEmitter {
  constructor({ id, cfg, warnings }) {
    super();
    this.setMaxListeners(0);
    this.id = id;
    this.config = cfg;
    this.warnings = warnings;
    this.status = 'queued';
    this.stopReason = null;
    this.error = null;
    this.createdAt = new Date().toISOString();
    this.startedAt = null;
    this.finishedAt = null;
    this.results = [];
    this.logs = [];
    this.stats = { attempted: 0, success: 0, failed: 0, skipped: 0 };
    this.current = { url: null, task: null, concurrency: 0 };
    this._index = 0;
    this._latencies = [];
    this._stopRequested = false;
    this._deadline = 0;
    this._controllers = new Set();
    this._logLines = [];
  }

  nextIndex() {
    this._index += 1;
    return this._index;
  }

  log(level, message, extra) {
    const entry = { ts: new Date().toISOString(), level, message, ...(extra ? { extra } : {}) };
    this.logs.push(entry);
    if (this.logs.length > 400) this.logs.shift();
    this._logLines.push(
      `${entry.ts} ${level.toUpperCase().padEnd(5)} ${message}${extra ? ` ${JSON.stringify(extra)}` : ''}`,
    );
    this.emit('log', entry);
    if (level === 'warn' || level === 'error') this.emit('update', this.publicState());
  }

  shouldStop() {
    if (this._stopRequested) return true;
    return this._deadline > 0 && Date.now() >= this._deadline;
  }

  elapsedMs() {
    return this.startedAt ? Date.now() - new Date(this.startedAt).getTime() : 0;
  }

  remainingMs() {
    return this._deadline ? Math.max(0, this._deadline - Date.now()) : 0;
  }

  record(result) {
    const entry = { testIndex: result.testIndex ?? this.nextIndex(), ...result, recordedAt: new Date().toISOString() };
    if (this.results.length < MAX_RESULTS_IN_MEMORY) this.results.push(entry);
    this.stats.attempted += 1;
    if (entry.status === 'success') this.stats.success += 1;
    else this.stats.failed += 1;
    if (typeof entry.latencyMs === 'number') this._latencies.push(entry.latencyMs);
    this.emit('update', this.publicState());
    return entry;
  }

  get aggregates() {
    if (this.config.mode !== 'stress') return null;
    const sorted = [...this._latencies].sort((a, b) => a - b);
    const total = sorted.reduce((sum, n) => sum + n, 0);
    const codes = {};
    for (const result of this.results) {
      const key = result.httpStatus === null ? 'network-error' : String(result.httpStatus);
      codes[key] = (codes[key] || 0) + 1;
    }
    const seconds = this.elapsedMs() / 1000;
    return {
      latencyMs: {
        min: sorted[0] ?? null,
        mean: sorted.length ? Math.round((total / sorted.length) * 10) / 10 : null,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99),
        max: sorted[sorted.length - 1] ?? null,
      },
      statusCodes: codes,
      requestsPerSecond: seconds > 0 ? Math.round((this.stats.attempted / seconds) * 100) / 100 : 0,
      errorRate: this.stats.attempted ? Math.round((this.stats.failed / this.stats.attempted) * 10000) / 100 : 0,
    };
  }

  get summary() {
    const attempted = this.stats.attempted;
    const requestedTests = this.config.mode === 'stress' ? this.config.requestCount : this.config.startUrls.length;
    return {
      id: this.id,
      mode: this.config.mode,
      engine: 'http',
      targetUrl: this.config.startUrls[0],
      startUrls: this.config.startUrls,
      requestedTests,
      requestedTestsScope: this.config.mode === 'stress' ? 'request_count' : 'start_urls',
      attemptedTests: attempted,
      skippedTests: this.stats.skipped,
      successCount: this.stats.success,
      failedCount: this.stats.failed,
      successRate: attempted ? Math.round((this.stats.success / attempted) * 10000) / 100 : 0,
      status: this.status,
      stopReason: this.stopReason,
      error: this.error,
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
      totalDurationSeconds:
        this.startedAt && this.finishedAt
          ? Math.round(((new Date(this.finishedAt) - new Date(this.startedAt)) / 1000) * 10) / 10
          : Math.round((this.elapsedMs() / 1000) * 10) / 10,
      configuration: this.config,
      warnings: this.warnings,
      aggregates: this.aggregates,
      browser: null,
      updatedAt: new Date().toISOString(),
    };
  }

  publicState() {
    return {
      ...this.summary,
      current: this.current,
      remainingMs: this.remainingMs(),
      elapsedMs: this.elapsedMs(),
      logs: this.logs.slice(-120),
      recentResults: this.results.slice(-100),
      progress:
        this.config.mode === 'stress'
          ? { known: true, completed: this.stats.attempted, total: this.config.requestCount }
          : { known: false, completed: this.stats.attempted, total: null },
    };
  }

  requestStop(reason = 'user_request') {
    if (this._stopRequested) return;
    this._stopRequested = true;
    this.stopReason = reason;
    this.log('warn', `Stop requested (${reason}). Aborting in-flight requests.`);
    for (const controller of this._controllers) controller.abort();
  }
}

export class HttpRunManager extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
    this.runs = new Map();
    this.active = 0;
    this.engine = 'http';
    this.supportsVideoMode = false;
  }

  async init() {
    return this;
  }

  list() {
    return [...this.runs.values()]
      .map((run) => ({
        id: run.id,
        mode: run.config.mode,
        status: run.status,
        startedAt: run.startedAt,
        targetUrl: run.config.startUrls[0],
        attemptedTests: run.stats.attempted,
        successCount: run.stats.success,
        failedCount: run.stats.failed,
        live: run.status === 'running' || run.status === 'queued',
      }))
      .sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)))
      .slice(0, 50);
  }

  get(id) {
    return this.runs.get(id) || null;
  }

  async getReport(id) {
    const run = this.runs.get(id);
    if (!run) return null;
    return { summary: run.summary, results: run.results };
  }

  async readArtifact(id, name) {
    const run = this.runs.get(id);
    if (!run) return null;
    if (name === 'summary.json') return Buffer.from(JSON.stringify(run.summary, null, 2));
    if (name === 'config.json') return Buffer.from(JSON.stringify(run.config, null, 2));
    if (name === 'views.jsonl') return Buffer.from(run.results.map((entry) => JSON.stringify(entry)).join('\n'));
    if (name === 'log.txt') return Buffer.from(`${run._logLines.join('\n')}\n`);
    return null;
  }

  async create(rawConfig) {
    if (this.active >= config.testing.maxConcurrentRuns) {
      const error = new Error(
        `The lab is already running ${this.active} session(s), which is the configured maximum.`,
      );
      error.status = 429;
      throw error;
    }

    const validation = await validateRunConfig(rawConfig);
    if (!validation.ok) throw new ValidationError(validation.errors, validation.warnings);

    if (validation.config.mode === 'video') {
      throw new ValidationError(
        {
          mode:
            'Video mode needs a real browser to measure playback, and this deployment runs on serverless hosting where no browser exists. Pageview and Stress modes work here; run the Docker or VPS install for playback verification.',
        },
        validation.warnings,
      );
    }

    const id = `run_${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`;
    const run = new HttpTestRun({ id, cfg: validation.config, warnings: validation.warnings });
    this.runs.set(id, run);
    this.active += 1;
    this.emit('change');

    this._execute(run).catch((error) => {
      log.error(`Run ${id} crashed`, error.message);
      run.status = 'failed';
      run.error = error.message;
      run.finishedAt = new Date().toISOString();
      run.emit('done');
    });

    return run;
  }

  async _fetchOnce(run, url) {
    const controller = new AbortController();
    run._controllers.add(controller);
    const timer = setTimeout(() => controller.abort(), run.config.navigationTimeout);
    const started = Date.now();
    try {
      const response = await fetch(url, {
        redirect: 'follow',
        signal: controller.signal,
        headers: {
          'user-agent': USER_AGENT,
          'accept-language': run.config.locale,
          accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        },
      });
      const ttfbMs = Date.now() - started;
      let body = '';
      let bytes = 0;
      const contentType = response.headers.get('content-type') || '';
      if (/text\/html|application\/xhtml|text\/plain/i.test(contentType) && response.body) {
        const reader = response.body.getReader();
        const chunks = [];
        while (bytes < MAX_BODY_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          chunks.push(Buffer.from(value));
          bytes += value.length;
        }
        body = Buffer.concat(chunks).toString('utf8');
      }
      return {
        httpStatus: response.status,
        finalUrl: response.url,
        redirected: response.redirected,
        contentType,
        bytes,
        ttfbMs,
        latencyMs: Date.now() - started,
        body,
      };
    } catch (error) {
      return {
        httpStatus: null,
        latencyMs: Date.now() - started,
        ttfbMs: null,
        error: controller.signal.aborted
          ? `Timed out after ${run.config.navigationTimeout} ms`
          : `${error.name}: ${error.message}`,
      };
    } finally {
      clearTimeout(timer);
      run._controllers.delete(controller);
    }
  }

  async _pageview(run, url) {
    run.current = { url, task: 'navigating', concurrency: run.current.concurrency };
    const response = await this._fetchOnce(run, url);
    const pageTitle = response.body ? extractTitle(response.body) : null;
    const playerDetected = response.body ? /<video[\s>]/i.test(response.body) : false;
    const succeeded = response.httpStatus !== null && response.httpStatus < 400 && Boolean(response.body);

    run.record({
      status: succeeded ? 'success' : 'failed',
      url,
      finalUrl: response.finalUrl ?? null,
      httpStatus: response.httpStatus,
      pageTitle,
      playerDetected,
      playbackStatus: null,
      contentType: response.contentType ?? null,
      bytes: response.bytes ?? 0,
      ttfbMs: response.ttfbMs,
      latencyMs: response.latencyMs,
      redirected: Boolean(response.redirected),
      errorMessage: response.error ?? (succeeded ? null : `HTTP ${response.httpStatus}: no usable HTML was returned.`),
      timestamp: new Date().toISOString(),
    });

    if (run.config.enableCrawling && response.body && !run.shouldStop()) {
      const origin = new URL(url).origin;
      const links = extractLinks(response.body, url)
        .filter((link) => new URL(link).origin === origin && link !== url)
        .slice(0, run.config.maxCrawlHops);
      if (links.length) run.log('info', `Found ${links.length} same-origin link(s) to follow from ${url}.`);
      for (const link of links) {
        if (run.shouldStop()) break;
        const crawled = await this._fetchOnce(run, link);
        const title = crawled.body ? extractTitle(crawled.body) : null;
        const ok = crawled.httpStatus !== null && crawled.httpStatus < 400;
        run.record({
          status: ok ? 'success' : 'failed',
          url: link,
          finalUrl: crawled.finalUrl ?? null,
          httpStatus: crawled.httpStatus,
          pageTitle: title,
          playerDetected: crawled.body ? /<video[\s>]/i.test(crawled.body) : false,
          playbackStatus: null,
          contentType: crawled.contentType ?? null,
          bytes: crawled.bytes ?? 0,
          ttfbMs: crawled.ttfbMs,
          latencyMs: crawled.latencyMs,
          redirected: Boolean(crawled.redirected),
          crawled: true,
          errorMessage: crawled.error ?? (ok ? null : `HTTP ${crawled.httpStatus}`),
          timestamp: new Date().toISOString(),
        });
      }
    }
  }

  async _stressOnce(run, url) {
    const response = await this._fetchOnce(run, url);
    const ok = response.httpStatus !== null && response.httpStatus < 400;
    run.record({
      status: ok ? 'success' : 'failed',
      url,
      httpStatus: response.httpStatus,
      pageTitle: null,
      playerDetected: false,
      playbackStatus: null,
      latencyMs: response.latencyMs,
      ttfbMs: response.ttfbMs,
      bytes: response.bytes ?? 0,
      errorMessage: response.error ?? (ok ? null : `HTTP ${response.httpStatus}`),
      timestamp: new Date().toISOString(),
    });
  }

  async _execute(run) {
    run.status = 'running';
    run.startedAt = new Date().toISOString();
    run._deadline = Date.now() + run.config.effectiveSeconds * 1000;
    for (const warning of run.warnings) run.log('warn', warning);
    run.log(
      'info',
      `Starting ${run.config.mode} run with the HTTP engine: ${run.config.startUrls.length} start URL(s), concurrency ${run.config.maxConcurrency}.`,
    );
    run.log(
      'info',
      'This deployment measures HTTP responses only. Playback verification needs the browser engine (Docker or VPS install).',
    );

    const urls = run.config.startUrls;
    const total = run.config.mode === 'stress' ? run.config.requestCount : urls.length;
    let cursor = 0;
    const workerCount = Math.min(run.config.maxConcurrency, Math.max(1, total));

    const workers = Array.from({ length: workerCount }, async () => {
      while (!run.shouldStop()) {
        const index = cursor;
        if (index >= total) return;
        cursor += 1;
        const url = urls[index % urls.length];
        run.current = {
          url,
          task: run.config.mode === 'stress' ? 'request' : 'navigate',
          concurrency: run.current.concurrency + 1,
        };
        try {
          if (run.config.mode === 'stress') await this._stressOnce(run, url);
          else await this._pageview(run, url);
        } catch (error) {
          run.record({
            status: 'failed',
            url,
            httpStatus: null,
            pageTitle: null,
            playerDetected: false,
            playbackStatus: null,
            latencyMs: null,
            errorMessage: `${error.name}: ${error.message}`,
            timestamp: new Date().toISOString(),
          });
        } finally {
          run.current.concurrency = Math.max(0, run.current.concurrency - 1);
        }
      }
    });

    await Promise.all(workers);

    run.stats.skipped = Math.max(0, total - run.stats.attempted);
    if (run._stopRequested) {
      run.status = 'stopped';
      run.stopReason = run.stopReason || 'user_request';
    } else if (run.stats.skipped > 0) {
      run.status = 'partial';
      run.stopReason = 'time_budget_exhausted';
    } else {
      run.status = 'completed';
      run.stopReason = 'work_completed';
    }
    run.finishedAt = new Date().toISOString();
    run.current = { url: null, task: null, concurrency: 0 };
    run.log(
      'info',
      `Finished: ${run.stats.success} succeeded, ${run.stats.failed} failed, ${run.stats.skipped} skipped (${run.stopReason}).`,
    );
    run.emit('update', run.publicState());
    run.emit('done');
    this.active = Math.max(0, this.active - 1);
    this.emit('change');
  }

  async stop(id, { force = false } = {}) {
    const run = this.runs.get(id);
    if (!run) return false;
    if (run.status !== 'running' && run.status !== 'queued') return false;
    run.requestStop(force ? 'force_stop' : 'user_request');
    return true;
  }

  async remove(id) {
    const run = this.runs.get(id);
    if (!run) return false;
    if (run.status === 'running') return false;
    this.runs.delete(id);
    this.emit('change');
    return true;
  }
}
