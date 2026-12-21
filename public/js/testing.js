import { MODES, validateConfig } from '/shared/testing-config.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const toast = (...args) => window.SyncLoom?.toast(...args);

const ui = {
  form: $('#run-form'),
  status: $('#run-status'),
  subtitle: $('#run-subtitle'),
  log: $('#log-console'),
  resultsBody: $('#results-body'),
  resultCount: $('#result-count'),
  resultHint: $('#result-hint'),
  runList: $('#run-list'),
  progress: $('#progress'),
  progressLabel: $('#progress-label'),
  progressValue: $('#progress-value'),
  startBtn: $('#start-btn'),
  stopBtn: $('#stop-btn'),
  forceBtn: $('#force-btn'),
  runActions: $('#run-actions'),
  zip: $('#download-zip'),
  json: $('#download-json'),
};

const state = {
  currentId: null,
  stream: null,
  renderedResults: 0,
  logLines: [],
  statsTimer: null,
  pollTimer: null,
  capabilities: null,
};

/* ------------------------------------------------------------------ */
/* Form handling                                                       */
/* ------------------------------------------------------------------ */

function selectedMode() {
  return $('input[name="mode"]:checked')?.value || 'pageview';
}

function splitLines(value) {
  return String(value || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
}

function gatherConfig() {
  return {
    mode: selectedMode(),
    startUrls: splitLines($('#startUrls').value),
    maxConcurrency: Number($('#maxConcurrency').value),
    waitOnPage: Number($('#waitOnPage').value),
    endAfterSeconds: Number($('#endAfterSeconds').value),
    requestCount: Number($('#requestCount').value),
    enableCrawling: $('#enableCrawling').checked,
    crawlingLinkSelector: $('#crawlingLinkSelector').value,
    maxCrawlHops: Number($('#maxCrawlHops').value),
    timeBudgetSeconds: Number($('#timeBudgetSeconds').value),
    reserveSeconds: Number($('#reserveSeconds').value),
    navigationTimeout: Number($('#navigationTimeout').value),
    playerTimeout: Number($('#playerTimeout').value),
    locale: $('#locale').value,
    timezone: $('#timezone').value,
    blockUrlPatterns: splitLines($('#blockUrlPatterns').value),
    blockResourceTypes: $$('input[name="blockResourceTypes"]:checked').map((input) => input.value),
    headed: $('#headed').checked,
  };
}

function clearErrors() {
  $$('[data-error-for]').forEach((node) => { node.textContent = ''; });
  $$('[aria-invalid="true"]').forEach((node) => node.removeAttribute('aria-invalid'));
  $('#form-error').hidden = true;
  $('#form-warnings').replaceChildren();
}

function showErrors(errors) {
  clearErrors();
  let firstField = null;
  for (const [field, message] of Object.entries(errors || {})) {
    const target = $(`[data-error-for="${field}"]`);
    if (target) {
      target.textContent = message;
      const input = document.getElementById(field);
      if (input) {
        input.setAttribute('aria-invalid', 'true');
        if (!firstField) firstField = input;
      }
    }
  }
  if (!firstField && Object.keys(errors || {}).length) {
    const box = $('#form-error');
    box.hidden = false;
    box.textContent = Object.values(errors)[0];
  }
  firstField?.focus();
}

function showWarnings(warnings) {
  const list = $('#form-warnings');
  list.replaceChildren();
  (warnings || []).forEach((warning) => {
    const item = document.createElement('li');
    item.textContent = warning;
    list.appendChild(item);
  });
}

function updateModeUi() {
  const mode = selectedMode();
  const meta = MODES.find((entry) => entry.id === mode);
  $('#mode-help').textContent = meta ? meta.description : '';
  $('#field-requestCount').hidden = mode !== 'stress';
  ['enableCrawling', 'crawlingLinkSelector', 'maxCrawlHops'].forEach((field) => {
    $(`#field-${field}`).hidden = mode !== 'pageview';
  });
  $('#field-playerTimeout').hidden = mode !== 'video';
  $('#maxConcurrency').max = mode === 'stress' ? '50' : '6';
  const concurrency = Number($('#maxConcurrency').value);
  if (mode !== 'stress' && concurrency > 6) $('#maxConcurrency').value = '6';
  if (mode === 'stress' && concurrency < 2) $('#maxConcurrency').value = '2';
}

/* ------------------------------------------------------------------ */
/* Formatting                                                          */
/* ------------------------------------------------------------------ */

function formatMs(ms) {
  if (!Number.isFinite(ms)) return '—';
  if (ms < 1000) return `${Math.round(ms)} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

function formatSeconds(seconds) {
  if (!Number.isFinite(seconds)) return '—';
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h ? `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s` : `${m}m ${String(s).padStart(2, '0')}s`;
}

const STATUS_CLASS = {
  running: 'badge-info',
  queued: 'badge',
  completed: 'badge-success',
  stopped: 'badge-warn',
  failed: 'badge-danger',
  interrupted: 'badge-warn',
  idle: 'badge',
};

function setStatusBadge(status) {
  ui.status.textContent = status;
  ui.status.className = `badge ${STATUS_CLASS[status] || 'badge'}`;
}

/* ------------------------------------------------------------------ */
/* Logs                                                                */
/* ------------------------------------------------------------------ */

function appendLog(entry) {
  const line = document.createElement('span');
  line.className = `log-line ${entry.level || 'info'}`;
  const time = document.createElement('span');
  time.className = 'ts';
  time.textContent = new Date(entry.ts).toLocaleTimeString();
  line.appendChild(time);
  line.appendChild(document.createTextNode(entry.message));
  ui.log.appendChild(line);
  ui.log.scrollTop = ui.log.scrollHeight;
  state.logLines.push(`${entry.ts} ${entry.level} ${entry.message}`);
  if (state.logLines.length > 800) state.logLines.shift();
  while (ui.log.childElementCount > 500) ui.log.firstElementChild.remove();
}

function clearLogView() {
  ui.log.replaceChildren();
  state.logLines = [];
}

/* ------------------------------------------------------------------ */
/* Dashboard                                                           */
/* ------------------------------------------------------------------ */

function renderDashboard(run) {
  setStatusBadge(run.status || 'idle');
  ui.subtitle.textContent = run.id ? `Run ${run.id} · ${run.mode}` : 'Start a run to stream status here.';
  $('#m-mode').textContent = run.mode || '—';
  $('#m-elapsed').textContent = formatSeconds((run.elapsedMs || 0) / 1000);
  $('#m-remaining').textContent = run.remainingMs === null || run.remainingMs === undefined ? '—' : formatSeconds(run.remainingMs / 1000);
  $('#m-attempted').textContent = String(run.attemptedTests ?? 0);
  $('#m-success').textContent = String(run.successCount ?? 0);
  $('#m-failed').textContent = String(run.failedCount ?? 0);
  $('#m-skipped').textContent = String(run.skippedTests ?? 0);
  $('#m-concurrency').textContent = String(run.current?.concurrency ?? 0);
  $('#m-rate').textContent = run.attemptedTests ? `${run.successRate}%` : '—';
  $('#m-url').textContent = run.current?.url || run.targetUrl || '—';
  $('#m-task').textContent = run.current?.task || (run.status === 'completed' ? 'Finished' : '—');

  const progress = run.progress;
  if (progress?.known && progress.total) {
    ui.progress.classList.remove('indeterminate');
    const percent = Math.min(100, Math.round((progress.completed / progress.total) * 100));
    ui.progress.querySelector('i').style.width = `${percent}%`;
    ui.progressLabel.textContent = `${progress.completed} of ${progress.total} requests`;
    ui.progressValue.textContent = `${percent}%`;
  } else if (run.status === 'running') {
    ui.progress.classList.add('indeterminate');
    ui.progress.querySelector('i').style.width = '30%';
    ui.progressLabel.textContent = `${run.attemptedTests ?? 0} test(s) completed · open-ended until the time budget ends`;
    ui.progressValue.textContent = '';
  } else {
    ui.progress.classList.remove('indeterminate');
    ui.progress.querySelector('i').style.width = run.attemptedTests ? '100%' : '0%';
    ui.progressLabel.textContent = run.attemptedTests ? `${run.attemptedTests} test(s) completed` : 'No active run';
    ui.progressValue.textContent = '';
  }

  if (run.aggregates?.latencyMs) {
    const { p50, p95, p99 } = run.aggregates.latencyMs;
    ui.resultHint.textContent = `Latency p50 ${formatMs(p50)} · p95 ${formatMs(p95)} · p99 ${formatMs(p99)} · ${run.aggregates.requestsPerSecond} req/s`;
  }

  const active = ['queued', 'running'].includes(run.status);
  ui.runActions.hidden = !run.id;
  ui.stopBtn.disabled = !active;
  ui.forceBtn.disabled = !active;
  ui.startBtn.disabled = active;
  if (run.id) {
    ui.zip.hidden = active;
    ui.json.hidden = active;
    ui.zip.href = `/api/testing/runs/${run.id}/download.zip`;
    ui.json.href = `/api/testing/runs/${run.id}/report?format=json`;
  }

  renderResults(run.recentResults || [], run.mode);
  if (Array.isArray(run.logs) && run.logs.length && state.logLines.length === 0) {
    clearLogView();
    run.logs.forEach(appendLog);
  }
}

function resultDetail(result) {
  if (result.mode === 'pageview') {
    const bits = [];
    if (result.httpStatus !== null) bits.push(`HTTP ${result.httpStatus}`);
    if (result.pageTitle) bits.push(`“${result.pageTitle}”`);
    if (result.resourceSummary) bits.push(`${result.resourceSummary.total} requests, ${result.resourceSummary.failed} failed, ${result.resourceSummary.blocked} blocked`);
    if (result.errorMessage) bits.push(result.errorMessage);
    return bits.join(' · ');
  }
  if (result.mode === 'video') {
    const bits = [];
    if (result.playerDetected) bits.push(`player: ${result.playerKind}`);
    bits.push(
      result.playbackVerified
        ? `playback verified locally, ${result.actualPlayedSeconds}s advanced`
        : 'playback not verified',
    );
    if (result.mediaDurationSeconds) bits.push(`media ${formatSeconds(result.mediaDurationSeconds)}`);
    if (result.buffering) bits.push('buffering seen');
    if (result.viewCounting === 'not_verifiable') bits.push('public view count: not verifiable here');
    if (result.errorMessage) bits.push(result.errorMessage);
    return bits.join(' · ');
  }
  if (result.mode === 'stress') {
    return `HTTP ${result.httpStatus ?? '—'} · ${formatMs(result.latencyMs)} · ${(result.bytes / 1024).toFixed(1)} KB${result.errorMessage ? ` · ${result.errorMessage}` : ''}`;
  }
  return result.errorMessage || '';
}

function renderResults(results, mode) {
  ui.resultCount.textContent = String(results.length);
  if (!results.length) {
    ui.resultsBody.innerHTML = '<tr><td colspan="5" class="faint">No results yet.</td></tr>';
    state.renderedResults = 0;
    return;
  }
  if (state.renderedResults === results.length) return;
  state.renderedResults = results.length;
  const rows = document.createDocumentFragment();
  for (const result of results.slice(-100)) {
    const tr = document.createElement('tr');
    const index = document.createElement('td');
    index.textContent = String(result.testIndex ?? '');
    const status = document.createElement('td');
    const badge = document.createElement('span');
    badge.className = `badge ${result.status === 'success' ? 'badge-success' : 'badge-danger'}`;
    badge.textContent = result.status;
    status.appendChild(badge);
    const url = document.createElement('td');
    url.className = 'url-cell';
    url.textContent = result.url || '';
    url.title = result.url || '';
    const detail = document.createElement('td');
    detail.textContent = resultDetail(result);
    const duration = document.createElement('td');
    duration.textContent = formatMs(result.durationMs ?? result.latencyMs);
    tr.append(index, status, url, detail, duration);
    rows.appendChild(tr);
  }
  ui.resultsBody.replaceChildren(rows);
  if (mode === 'video') {
    ui.resultHint.textContent = '“Verified” means the playhead advanced in the browser. It is not a statement about YouTube view counts.';
  }
}

/* ------------------------------------------------------------------ */
/* Streaming                                                           */
/* ------------------------------------------------------------------ */

function closeStream() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
  if (state.stream) {
    state.stream.close();
    state.stream = null;
  }
  if (state.statsTimer) {
    clearInterval(state.statsTimer);
    state.statsTimer = null;
  }
}

function watchRun(id) {
  closeStream();
  state.currentId = id;
  state.renderedResults = 0;
  clearLogView();
  if (state.capabilities?.engine === 'http') {
    watchRunByPolling(id);
    return;
  }
  const stream = new EventSource(`/api/testing/runs/${id}/stream`);
  state.stream = stream;

  stream.addEventListener('state', (event) => {
    try {
      renderDashboard(JSON.parse(event.data));
    } catch (error) {
      // a malformed frame is skipped rather than breaking the dashboard
    }
  });
  stream.addEventListener('log', (event) => {
    try {
      appendLog(JSON.parse(event.data));
    } catch (error) { /* ignore */ }
  });
  stream.addEventListener('done', (event) => {
    try {
      const run = JSON.parse(event.data);
      renderDashboard(run);
      toast(`Run ${run.status}: ${run.successCount} succeeded, ${run.failedCount} failed`, run.status === 'completed' ? 'success' : 'warn', 6000);
    } catch (error) { /* ignore */ }
    closeStream();
    refreshRuns();
  });
  stream.onerror = () => {
    if (state.stream) ui.subtitle.textContent = 'Stream interrupted. Reconnecting…';
  };

  state.statsTimer = setInterval(async () => {
    try {
      const response = await fetch('/api/testing/system');
      const data = await response.json();
      if (data.ok) $('#m-memory').textContent = `${data.memoryRssMb} MB`;
    } catch (error) { /* stats are optional */ }
  }, 5000);
}

/**
 * Serverless hosts cannot hold a streaming response open, so the dashboard polls
 * the same run state the engine keeps in memory.
 */
function watchRunByPolling(id) {
  let timer = null;
  let lastLog = 0;
  const tick = async () => {
    if (state.currentId !== id) return;
    try {
      const response = await fetch(`/api/testing/runs/${id}`, { cache: 'no-store' });
      if (!response.ok) throw new Error('Run state unavailable');
      const data = await response.json();
      const run = data.run;
      renderDashboard(run);
      const logs = run.logs || [];
      for (let i = lastLog; i < logs.length; i += 1) appendLog(logs[i]);
      lastLog = logs.length;
      if (run.status !== 'running' && run.status !== 'queued') {
        clearInterval(timer);
        toast(`Run ${run.status}: ${run.successCount} succeeded, ${run.failedCount} failed`, run.status === 'completed' ? 'success' : 'warn', 6000);
        refreshRuns();
      }
    } catch (error) {
      clearInterval(timer);
      toast(error.message, 'error');
    }
  };
  tick();
  timer = setInterval(tick, 1500);
  state.pollTimer = timer;
}

/* ------------------------------------------------------------------ */
/* Runs list                                                           */
/* ------------------------------------------------------------------ */

async function refreshRuns() {
  try {
    const response = await fetch('/api/testing/runs');
    const data = await response.json();
    if (!data.ok) return;
    ui.runList.replaceChildren();
    if (!data.runs.length) {
      const empty = document.createElement('p');
      empty.className = 'hint';
      empty.textContent = 'No runs recorded yet.';
      ui.runList.appendChild(empty);
      return;
    }
    for (const run of data.runs) {
      const row = document.createElement('div');
      row.className = 'run-row';
      const badge = document.createElement('span');
      badge.className = `badge ${STATUS_CLASS[run.status] || 'badge'}`;
      badge.textContent = run.status;
      const info = document.createElement('div');
      const url = document.createElement('div');
      url.className = 'url';
      url.textContent = run.targetUrl || '—';
      url.title = run.targetUrl || '';
      const sub = document.createElement('div');
      sub.className = 'sub';
      sub.textContent = `${run.mode} · ${run.successCount}/${run.attemptedTests} succeeded · ${run.startedAt ? new Date(run.startedAt).toLocaleString() : ''}`;
      info.append(url, sub);
      const actions = document.createElement('div');
      actions.className = 'row';
      actions.style.gap = '4px';
      const open = document.createElement('button');
      open.className = 'btn btn-sm';
      open.type = 'button';
      open.textContent = 'Open';
      open.addEventListener('click', () => loadRun(run.id));
      const zip = document.createElement('a');
      zip.className = 'btn btn-sm btn-ghost';
      zip.href = `/api/testing/runs/${run.id}/download.zip`;
      zip.textContent = 'ZIP';
      actions.append(open, zip);
      row.append(badge, info, actions);
      ui.runList.appendChild(row);
    }
  } catch (error) {
    // the list is a convenience; failing to load it must not break the form
  }
}

async function loadRun(id) {
  try {
    const response = await fetch(`/api/testing/runs/${id}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Run not found.');
    if (data.live) {
      renderDashboard(data.run);
      watchRun(id);
    } else {
      closeStream();
      state.currentId = id;
      renderDashboard({ ...data.run, recentResults: data.results || [], logs: [] });
      clearLogView();
      appendLog({ ts: new Date().toISOString(), level: 'info', message: `Loaded stored run ${id} (${data.run.status}).` });
      appendLog({ ts: new Date().toISOString(), level: 'info', message: `Stop reason: ${data.run.stopReason || 'unknown'}. Attempted ${data.run.attemptedTests}, succeeded ${data.run.successCount}, failed ${data.run.failedCount}.` });
    }
    document.getElementById('live-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Submit                                                              */
/* ------------------------------------------------------------------ */

async function startRun(event) {
  event.preventDefault();
  clearErrors();
  const config = gatherConfig();

  const clientValidation = validateConfig(config);
  const errors = { ...clientValidation.errors };
  if (!$('#authorised').checked) {
    errors.authorised = 'Confirm that you own these sites or have written permission to test them.';
  }
  if (Object.keys(errors).length) {
    showErrors(errors);
    showWarnings(clientValidation.warnings);
    toast('Check the highlighted fields.', 'warn');
    return;
  }
  showWarnings(clientValidation.warnings);

  ui.startBtn.disabled = true;
  const originalLabel = ui.startBtn.innerHTML;
  ui.startBtn.textContent = 'Starting…';
  try {
    const response = await fetch('/api/testing/runs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...config, authorised: true }),
    });
    const data = await response.json();
    if (!response.ok) {
      showErrors(data.errors || { _: data.message || 'The run could not be started.' });
      toast(data.message || 'The run could not be started.', 'error');
      return;
    }
    toast('Run started', 'success');
    renderDashboard(data.run);
    watchRun(data.run.id);
    refreshRuns();
  } catch (error) {
    toast(`Could not reach the server: ${error.message}`, 'error');
  } finally {
    ui.startBtn.disabled = false;
    ui.startBtn.innerHTML = originalLabel;
  }
}

async function stopRun(force) {
  if (!state.currentId) return;
  try {
    const response = await fetch(`/api/testing/runs/${state.currentId}/stop${force ? '?force=1' : ''}`, { method: 'POST' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'Stop failed.');
    toast(data.message || 'Stop requested', force ? 'warn' : 'info');
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

async function loadCapabilities() {
  try {
    const response = await fetch('/api/testing/schema');
    const data = await response.json();
    if (!data.ok) return;
    state.capabilities = data;
    $('#capability-badge').textContent = data.allowPrivateTargets ? 'Private targets allowed by config' : 'Public targets only';
    $('#private-notice').innerHTML = data.allowPrivateTargets
      ? '<div><strong>Private targets are allowed</strong> on this deployment (ALLOW_PRIVATE_TARGETS=1). Only use this on your own machines.</div>'
      : '<div><strong>Private and loopback targets are blocked.</strong> Set ALLOW_PRIVATE_TARGETS=1 on the server to test a local site.</div>';
    if (data.maxConcurrentRuns) {
      $('#run-subtitle').textContent = `Up to ${data.maxConcurrentRuns} run(s) at once. Nothing is simulated: every number comes from the engine.`;
    }
    if (data.supportsVideoMode === false) {
      const videoInput = $('input[name="mode"][value="video"]');
      if (videoInput) {
        videoInput.disabled = true;
        if (videoInput.checked) $('input[name="mode"][value="pageview"]').checked = true;
      }
      const card = $('#mode-card-video');
      if (card) card.classList.add('is-disabled');
      const note = $('#mode-video-note');
      if (note) note.textContent = 'Needs the browser engine. Unavailable on serverless hosting — pageview and stress still work.';
      updateModeUi();
    }
  } catch (error) {
    $('#capability-badge').textContent = 'Capabilities unavailable';
  }
}

function init() {
  updateModeUi();
  $$('input[name="mode"]').forEach((input) => input.addEventListener('change', updateModeUi));
  ui.form.addEventListener('submit', startRun);
  $('#reset-btn').addEventListener('click', () => setTimeout(() => { clearErrors(); updateModeUi(); }, 0));
  ui.stopBtn.addEventListener('click', () => stopRun(false));
  ui.forceBtn.addEventListener('click', () => {
    if (window.confirm('Force stop closes browser contexts immediately. In-flight results may be lost. Continue?')) stopRun(true);
  });
  $('#clear-log-btn').addEventListener('click', clearLogView);
  $('#copy-log-btn').addEventListener('click', async () => {
    const ok = await window.SyncLoom.copyText(state.logLines.join('\n'));
    toast(ok ? 'Log copied' : 'Copy failed', ok ? 'success' : 'warn');
  });
  $('#refresh-runs-btn').addEventListener('click', refreshRuns);

  loadCapabilities();
  refreshRuns();

  const params = new URLSearchParams(window.location.search);
  if (params.get('run')) loadRun(params.get('run'));
}

init();
