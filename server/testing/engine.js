import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { config, paths } from '../config.js';
import { appendJsonl, atomicWrite, ensureDir, readJson, readJsonl } from '../lib/atomic.js';
import { createLogger } from '../lib/logger.js';
import { launchBrowser } from './browser.js';
import { runPageview, runStress, runVideo } from './modes.js';
import { validateRunConfig } from './validator.js';

const log = createLogger('engine');
const MODE_RUNNERS = { pageview: runPageview, video: runVideo, stress: runStress };
const MAX_RESULTS_IN_MEMORY = 5000;

export class ValidationError extends Error {
  constructor(errors, warnings = []) {
    super('Configuration validation failed.');
    this.name = 'ValidationError';
    this.status = 400;
    this.errors = errors;
    this.warnings = warnings;
  }
}

function percentile(sorted, p) {
  if (!sorted.length) return null;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

export class TestRun extends EventEmitter {
  constructor({ id, cfg, warnings = [] }) {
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
    this.dir = path.join(paths.runs, id);
    this.results = [];
    this.stats = { attempted: 0, success: 0, failed: 0, skipped: 0 };
    this.logs = [];
    this.current = { url: null, task: null, concurrency: 0 };
    this._index = 0;
    this._contexts = new Set();
    this._aborts = new Set();
    this._stopRequested = false;
    this._deadline = 0;
    this._writeChain = Promise.resolve();
    this._summaryTimer = null;
    this._summaryDirty = false;
    this._latencies = [];
    this._browser = null;
    this.executablePath = null;
  }

  nextIndex() {
    this._index += 1;
    return this._index;
  }

  registerContext(context) {
    this._contexts.add(context);
    this.current.concurrency = this._contexts.size;
    this._emitUpdate();
  }

  unregisterContext(context) {
    if (context) this._contexts.delete(context);
    this.current.concurrency = this._contexts.size;
    this._emitUpdate();
  }

  registerAbort(controller) {
    this._aborts.add(controller);
  }

  unregisterAbort(controller) {
    this._aborts.delete(controller);
  }

  setCurrent(patch) {
    this.current = { ...this.current, ...patch };
    this._emitUpdate();
  }

  shouldStop() {
    if (this._stopRequested) return true;
    return this._deadline > 0 && Date.now() >= this._deadline;
  }

  remainingMs() {
    if (!this._deadline) return 0;
    return Math.max(0, this._deadline - Date.now());
  }

  elapsedMs() {
    if (!this.startedAt) return 0;
    return Date.now() - new Date(this.startedAt).getTime();
  }

  log(level, message, extra) {
    const entry = { ts: new Date().toISOString(), level, message, ...(extra ? { extra } : {}) };
    this.logs.push(entry);
    if (this.logs.length > 600) this.logs.shift();
    const line = `${entry.ts} ${level.toUpperCase().padEnd(5)} ${message}${extra ? ` ${JSON.stringify(extra)}` : ''}\n`;
    this._writeChain = this._writeChain
      .then(() => fs.appendFile(path.join(this.dir, 'log.txt'), line, 'utf8'))
      .catch(() => {});
    this.emit('log', entry);
    if (level === 'warn' || level === 'error') this.emit('update', this.publicState());
  }

  skip(reason) {
    this.stats.skipped += 1;
    this.log('warn', `Skipped work: ${reason}`);
  }

  record(result) {
    const entry = {
      testIndex: result.testIndex ?? this.nextIndex(),
      ...result,
      recordedAt: new Date().toISOString(),
    };
    if (this.results.length < MAX_RESULTS_IN_MEMORY) this.results.push(entry);
    this.stats.attempted += 1;
    if (entry.status === 'success') this.stats.success += 1;
    else this.stats.failed += 1;
    if (typeof entry.latencyMs === 'number') this._latencies.push(entry.latencyMs);

    this._writeChain = this._writeChain
      .then(() => appendJsonl(path.join(this.dir, 'views.jsonl'), entry))
      .catch((error) => {
        log.error(`Failed to append result for run ${this.id}`, error.message);
      });

    this._scheduleSummaryWrite();
    this._emitUpdate();
    return entry;
  }

  _emitUpdate() {
    this.emit('update', this.publicState());
  }

  _scheduleSummaryWrite() {
    this._summaryDirty = true;
    if (this._summaryTimer) return;
    this._summaryTimer = setTimeout(() => {
      this._summaryTimer = null;
      if (!this._summaryDirty) return;
      this._summaryDirty = false;
      this.writeSummary().catch((error) => log.warn(`Summary write failed for ${this.id}`, error.message));
    }, 800);
    this._summaryTimer.unref?.();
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
        min: sorted.length ? sorted[0] : null,
        mean: sorted.length ? Math.round((total / sorted.length) * 10) / 10 : null,
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99),
        max: sorted.length ? sorted[sorted.length - 1] : null,
      },
      statusCodes: codes,
      requestsPerSecond: seconds > 0 ? Math.round((this.stats.attempted / seconds) * 100) / 100 : 0,
      errorRate: this.stats.attempted ? Math.round((this.stats.failed / this.stats.attempted) * 10000) / 100 : 0,
    };
  }

  get summary() {
    const attempted = this.stats.attempted;
    const requestedTests =
      this.config.mode === 'stress' ? this.config.requestCount : this.config.startUrls.length;
    return {
      id: this.id,
      mode: this.config.mode,
      engine: 'browser',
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
      totalDurationSeconds: this.finishedAt && this.startedAt
        ? Math.round(((new Date(this.finishedAt) - new Date(this.startedAt)) / 1000) * 10) / 10
        : Math.round((this.elapsedMs() / 1000) * 10) / 10,
      configuration: this.config,
      warnings: this.warnings,
      aggregates: this.aggregates,
      browser: this.executablePath ? { executablePath: this.executablePath } : null,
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
      progress: this.progress(),
    };
  }

  progress() {
    if (this.config.mode === 'stress') {
      return { known: true, completed: this.stats.attempted, total: this.config.requestCount };
    }
    return { known: false, completed: this.stats.attempted, total: null };
  }

  async writeSummary() {
    await atomicWrite(path.join(this.dir, 'summary.json'), JSON.stringify(this.summary, null, 2));
  }

  requestStop(reason = 'user_request') {
    if (this._stopRequested) return;
    this._stopRequested = true;
    this.stopReason = reason;
    this.log('warn', `Stop requested (${reason}). Finishing in-flight work, then shutting down.`);
    for (const controller of this._aborts) controller.abort(new Error('run stopped'));
    if (reason === 'time_budget_exhausted') {
      this.log('warn', 'The time budget was exhausted; no new work will be scheduled.');
    }
  }

  async forceClose() {
    for (const context of this._contexts) {
      await Promise.race([context.close(), new Promise((resolve) => setTimeout(resolve, 2000))]).catch(() => {});
    }
    this._contexts.clear();
    if (this._browser) await this._browser.close().catch(() => {});
  }
}

export class RunManager extends EventEmitter {
  constructor() {
    super();
    this.setMaxListeners(0);
    this.runs = new Map();
    this.history = new Map();
    this.active = 0;
    this._pruneTimer = null;
  }

  async init() {
    await ensureDir(paths.runs);
    await ensureDir(paths.shares);
    await ensureDir(paths.contact);
    await this.loadHistory();
    this._pruneTimer = setInterval(() => this.prune().catch(() => {}), 3600_000);
    this._pruneTimer.unref?.();
  }

  async loadHistory() {
    let entries = [];
    try {
      entries = await fs.readdir(paths.runs, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const summaryPath = path.join(paths.runs, entry.name, 'summary.json');
      try {
        const summary = await readJson(summaryPath);
        if (!summary?.id) continue;
        const interrupted = summary.status === 'running' || summary.status === 'queued';
        if (interrupted) {
          summary.status = 'interrupted';
          summary.stopReason = summary.stopReason || 'server_restart';
          summary.note = 'The server stopped before this run finished. Results already written to views.jsonl are preserved.';
        }
        this.history.set(summary.id, summary);
      } catch {
        // a run directory without a readable summary is ignored
      }
    }
    log.info(`Loaded ${this.history.size} previous run summaries.`);
  }

  async prune() {
    const cutoff = Date.now() - config.testing.runRetentionMs;
    for (const [id, summary] of this.history) {
      const created = new Date(summary.startedAt || summary.createdAt || 0).getTime();
      if (created && created < cutoff && !this.runs.has(id)) {
        await fs.rm(path.join(paths.runs, id), { recursive: true, force: true }).catch(() => {});
        this.history.delete(id);
      }
    }
  }

  list() {
    const live = [...this.runs.values()].map((run) => ({
      id: run.id,
      mode: run.config.mode,
      status: run.status,
      startedAt: run.startedAt,
      targetUrl: run.config.startUrls[0],
      attemptedTests: run.stats.attempted,
      successCount: run.stats.success,
      failedCount: run.stats.failed,
      live: true,
    }));
    const historical = [...this.history.values()]
      .filter((summary) => !this.runs.has(summary.id))
      .map((summary) => ({
        id: summary.id,
        mode: summary.mode,
        status: summary.status,
        startedAt: summary.startedAt,
        targetUrl: summary.targetUrl,
        attemptedTests: summary.attemptedTests,
        successCount: summary.successCount,
        failedCount: summary.failedCount,
        live: false,
      }));
    return [...live, ...historical].sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt))).slice(0, 50);
  }

  get(id) {
    return this.runs.get(id) || null;
  }

  async getReport(id) {
    const run = this.runs.get(id);
    if (run) return { summary: run.summary, results: run.results };
    const dir = path.join(paths.runs, id);
    const summary = await readJson(path.join(dir, 'summary.json')).catch(() => null);
    if (!summary) return null;
    const results = await readJsonl(path.join(dir, 'views.jsonl'));
    return { summary, results };
  }

  /** Read one report artifact regardless of which engine produced it. */
  async readArtifact(id, name) {
    const allowed = new Set(['summary.json', 'config.json', 'views.jsonl', 'log.txt']);
    if (!allowed.has(name)) return null;
    return fs.readFile(path.join(paths.runs, id, name)).catch(() => null);
  }

  async create(rawConfig) {
    if (this.active >= config.testing.maxConcurrentRuns) {
      const error = new Error(
        `The lab is already running ${this.active} session(s), which is the configured maximum. Stop a session or raise MAX_CONCURRENT_RUNS.`,
      );
      error.status = 429;
      throw error;
    }
    const validation = await validateRunConfig(rawConfig);
    if (!validation.ok) throw new ValidationError(validation.errors, validation.warnings);

    const id = `run_${new Date().toISOString().replace(/[-:.TZ]/g, '').slice(0, 14)}_${randomBytes(3).toString('hex')}`;
    const run = new TestRun({ id, cfg: validation.config, warnings: validation.warnings });
    await ensureDir(run.dir);
    await atomicWrite(path.join(run.dir, 'config.json'), JSON.stringify(validation.config, null, 2));
    this.runs.set(id, run);
    this.active += 1;
    this.emit('change');

    this._execute(run).catch((error) => {
      log.error(`Run ${id} crashed`, error.message);
    });
    return run;
  }

  async _execute(run) {
    const cfg = run.config;
    run.status = 'running';
    run.startedAt = new Date().toISOString();
    run._deadline = Date.now() + cfg.effectiveSeconds * 1000;
    for (const warning of run.warnings) run.log('warn', warning);
    run.log(
      'info',
      `Starting ${cfg.mode} run against ${cfg.startUrls.length} start URL(s) with concurrency ${cfg.maxConcurrency}.`,
    );
    run.log(
      'info',
      `Deadline in ${cfg.effectiveSeconds}s (stop-after ${cfg.endAfterSeconds}s, budget ${cfg.timeBudgetSeconds}s, reserve ${cfg.reserveSeconds}s).`,
    );

    let browser = null;
    try {
      const launched = await launchBrowser({ headed: cfg.headed });
      browser = launched.browser;
      run._browser = browser;
      run.executablePath = launched.executablePath;
      if (cfg.headed && !launched.headed) {
        run.warnings.push('A visible window was requested but ALLOW_HEADED is not enabled on the server, so headless Chromium was used.');
        run.log('warn', 'Visible window requested but not permitted by server configuration; using headless Chromium.');
      }
      run.log('info', `Chromium ready (${launched.executablePath}).`);
      await run.writeSummary();

      const runner = MODE_RUNNERS[cfg.mode];
      if (!runner) throw new Error(`No runner registered for mode "${cfg.mode}".`);
      await runner(run, browser);

      if (run.shouldStop() && !run.stopReason) run.stopReason = 'time_budget_exhausted';
      if (!run.stopReason) run.stopReason = 'work_completed';
      run.status = run.stopReason === 'work_completed' ? 'completed' : 'stopped';
    } catch (error) {
      run.error = error.message;
      run.stopReason = 'error';
      run.status = 'failed';
      run.log('error', `Run failed: ${error.message}`);
      log.error(`Run ${run.id} failed`, error.stack?.split('\n')[1]?.trim());
    } finally {
      run.finishedAt = new Date().toISOString();
      run.current = { url: null, task: null, concurrency: 0 };
      await run._writeChain.catch(() => {});
      await run.writeSummary().catch((error) => log.error(`Final summary write failed for ${run.id}`, error.message));
      if (browser) await browser.close().catch(() => {});
      run._browser = null;
      this.active = Math.max(0, this.active - 1);
      this.history.set(run.id, run.summary);
      run.log('info', `Run ${run.status}. ${run.stats.success} succeeded, ${run.stats.failed} failed, ${run.stats.skipped} skipped.`);
      run.emit('update', run.publicState());
      run.emit('done');
      this.emit('change');
    }
  }

  async stop(id, { force = false } = {}) {
    const run = this.runs.get(id);
    if (!run) return false;
    run.requestStop('user_request');
    if (force) await run.forceClose();
    return true;
  }

  async remove(id) {
    const run = this.runs.get(id);
    if (run && run.status === 'running') return false;
    this.runs.delete(id);
    this.history.delete(id);
    await fs.rm(path.join(paths.runs, id), { recursive: true, force: true }).catch(() => {});
    return true;
  }
}

export function systemStats() {
  const memory = process.memoryUsage();
  const load = os.loadavg();
  return {
    uptimeSeconds: Math.round(process.uptime()),
    memoryRssMb: Math.round(memory.rss / 1024 / 1024),
    memoryHeapUsedMb: Math.round(memory.heapUsed / 1024 / 1024),
    loadAverage1m: Math.round(load[0] * 100) / 100,
    cpuCount: os.cpus().length,
    platform: `${os.platform()} ${os.release()}`,
  };
}
