const numberFormat = new Intl.NumberFormat('en-US');

const els = {
  form: document.getElementById('track-form'),
  input: document.getElementById('track-input'),
  submit: document.getElementById('track-submit'),
  status: document.getElementById('tracker-status'),
  empty: document.getElementById('tracker-empty'),
  tableWrap: document.getElementById('tracker-table-wrap'),
  body: document.getElementById('tracker-body'),
  snapshotAll: document.getElementById('snapshot-all'),
  interval: document.getElementById('snapshot-interval'),
  source: document.getElementById('tracker-source'),
  mode: document.getElementById('tracker-mode'),
};

let items = [];
let timer = null;
let busy = false;

function toast(message, type = 'info') {
  window.SyncLoom?.toast?.(message, type);
}

function setStatus(text) {
  if (els.status) els.status.textContent = text;
}

function formatCount(value) {
  return Number.isFinite(value) ? numberFormat.format(value) : '—';
}

function formatDelta(value) {
  if (!Number.isFinite(value)) return '—';
  if (value === 0) return '0';
  return `${value > 0 ? '+' : ''}${numberFormat.format(value)}`;
}

function deltaClass(value) {
  if (!Number.isFinite(value) || value === 0) return 'faint';
  return value > 0 ? 'delta-up' : 'delta-down';
}

function formatWhen(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  const diff = Date.now() - date.getTime();
  if (diff < 60_000) return 'just now';
  if (diff < 3_600_000) return `${Math.round(diff / 60_000)} min ago`;
  if (diff < 86_400_000) return `${Math.round(diff / 3_600_000)} h ago`;
  return date.toLocaleString();
}

function sparkline(series) {
  if (!Array.isArray(series) || series.length < 2) return '<span class="faint">needs 2 snapshots</span>';
  const values = series.map((point) => point.views);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const width = 92;
  const height = 26;
  const step = width / (values.length - 1);
  const points = values
    .map((value, index) => `${(index * step).toFixed(1)},${(height - 2 - ((value - min) / span) * (height - 4)).toFixed(1)}`)
    .join(' ');
  return `<svg class="spark" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" aria-hidden="true"><polyline points="${points}" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>`;
}

function row(item) {
  const thumb = `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`;
  const tr = document.createElement('tr');
  tr.dataset.videoId = item.videoId;
  tr.innerHTML = `
    <td>
      <div class="video-cell">
        <img src="${thumb}" alt="" width="80" height="45" loading="lazy">
        <div>
          <a href="https://www.youtube.com/watch?v=${item.videoId}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.title || item.videoId)}</a>
          <span class="faint">${escapeHtml(item.author || '')}</span>
        </div>
      </div>
    </td>
    <td><strong>${formatCount(item.current)}</strong></td>
    <td class="${deltaClass(item.changeSinceAdded)}">${formatDelta(item.changeSinceAdded)}</td>
    <td class="${deltaClass(item.changeSinceLast)}">${formatDelta(item.changeSinceLast)}</td>
    <td>${sparkline(item.series)}</td>
    <td><span class="when-line">${formatWhen(item.lastCheckedAt)}</span><span class="when-line faint">${item.snapshotCount} snapshot${item.snapshotCount === 1 ? '' : 's'}</span></td>
    <td>
      <div class="row" style="gap:4px;justify-content:flex-end">
        <button class="icon-btn" type="button" data-action="snapshot" data-id="${item.videoId}" aria-label="Take a snapshot now" data-tip="Snapshot"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M20 11a8 8 0 0 0-13.6-4.6L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 13.6 4.6L20 16"/><path d="M20 20v-4h-4"/></svg></button>
        <button class="icon-btn" type="button" data-action="remove" data-id="${item.videoId}" aria-label="Stop tracking this video" data-tip="Remove"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7l1 13h10l1-13"/><path d="M10 11v6M14 11v6"/></svg></button>
      </div>
    </td>`;
  return tr;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
}

function render() {
  const hasItems = items.length > 0;
  els.empty.hidden = hasItems;
  els.tableWrap.hidden = !hasItems;
  els.body.replaceChildren(...items.map(row));
  if (!hasItems) setStatus('No videos tracked yet.');
}

async function api(path, options) {
  const response = await fetch(path, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.ok === false) {
    const error = new Error(data.message || `Request failed (${response.status})`);
    error.data = data;
    throw error;
  }
  return data;
}

async function load() {
  try {
    const data = await api('/api/view-tracker');
    items = data.items || [];
    render();
    setStatus(items.length ? `${items.length} video${items.length === 1 ? '' : 's'} tracked · ${data.source === 'youtube-data-api' ? 'exact counts from the Data API' : 'counts read from the public watch page'}` : 'No videos tracked yet.');
    els.source.textContent = data.source === 'youtube-data-api' ? 'Data API counts' : 'Public page counts';
    els.mode.textContent = `Source: ${data.source === 'youtube-data-api' ? 'YouTube Data API (exact)' : 'public watch page (exact when present)'}`;
  } catch (error) {
    setStatus(`Could not load tracked videos: ${error.message}`);
    toast(error.message, 'error');
  }
}

async function addVideos(event) {
  event.preventDefault();
  const urls = els.input.value.split(/\n+/).map((line) => line.trim()).filter(Boolean);
  if (!urls.length) {
    toast('Add at least one link or video id.', 'error');
    els.input.focus();
    return;
  }
  els.submit.disabled = true;
  try {
    const data = await api('/api/view-tracker', { method: 'POST', body: JSON.stringify({ urls }) });
    els.input.value = '';
    for (const item of data.items || []) {
      const index = items.findIndex((entry) => entry.videoId === item.videoId);
      if (index >= 0) items[index] = item;
      else items.push(item);
    }
    render();
    const failed = data.failed || [];
    setStatus(`Added ${data.items.length} video${data.items.length === 1 ? '' : 's'}${failed.length ? `, ${failed.length} failed` : ''}.`);
    if (failed.length) toast(failed[0].error, 'error');
    else toast('Snapshot recorded.', 'success');
  } catch (error) {
    toast(error.message, 'error');
    setStatus(error.message);
  } finally {
    els.submit.disabled = false;
  }
}

async function snapshot(videoIds) {
  if (busy) return;
  busy = true;
  els.snapshotAll.disabled = true;
  try {
    const data = await api('/api/view-tracker/snapshot', {
      method: 'POST',
      body: JSON.stringify(videoIds ? { videoIds } : {}),
    });
    for (const item of data.items || []) {
      const index = items.findIndex((entry) => entry.videoId === item.videoId);
      if (index >= 0) items[index] = item;
      else items.push(item);
    }
    render();
    const failed = data.failed || [];
    setStatus(`Snapshot taken for ${data.items.length} video${data.items.length === 1 ? '' : 's'}${failed.length ? `, ${failed.length} could not be read` : ''}.`);
    if (failed.length) toast(failed[0].error, 'error');
    else toast('Snapshot recorded.', 'success');
  } catch (error) {
    toast(error.message, 'error');
    setStatus(error.message);
  } finally {
    busy = false;
    els.snapshotAll.disabled = false;
  }
}

async function remove(videoId) {
  try {
    await api(`/api/view-tracker/${videoId}`, { method: 'DELETE' });
    items = items.filter((item) => item.videoId !== videoId);
    render();
    toast('Stopped tracking that video.', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

els.form.addEventListener('submit', addVideos);
els.snapshotAll.addEventListener('click', () => snapshot());
els.body.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const { action, id } = button.dataset;
  if (action === 'snapshot') snapshot([id]);
  if (action === 'remove') remove(id);
});
els.interval.addEventListener('change', () => {
  if (timer) clearInterval(timer);
  timer = null;
  const seconds = Number(els.interval.value);
  if (seconds > 0) {
    timer = setInterval(() => {
      if (document.hidden || busy) return;
      snapshot();
    }, seconds * 1000);
    toast(`Automatic snapshots every ${seconds >= 60 ? `${seconds / 60} min` : `${seconds}s`}.`, 'info');
  }
});

load();
