import {
  extractVideoId,
  parseTimecode,
  formatClock,
  normalizeVideoInput,
  watchUrl,
} from '/shared/youtube.js';
import {
  LAYOUTS,
  MAX_VIDEOS,
  PLAYBACK_RATES,
  SESSION_VERSION,
} from '/shared/session.js';
import { decodeShare, encodeShare } from '/shared/share-code.js';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const toast = (...args) => window.SyncLoom?.toast(...args);

const STORAGE_KEY = 'syncloom:last-session';
const MAX_OPENED = 999;

const state = {
  videos: [],
  layout: 'auto',
  loopAll: false,
  sharedAudio: false,
  autoplay: true,
  driftCorrection: true,
  title: '',
  opened: 0,
  testing: false,
  cancelTest: false,
  syncToken: 0,
  lastDriftFix: 0,
  session: {
    running: false,
    durationSec: 0,
    endsAt: 0,
    loop: true,
    ticker: null,
    completed: false,
  },
};

let ytApiPromise = null;
let ticker = null;

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

function uid() {
  return Math.random().toString(36).slice(2, 10);
}

function setStatus(text, tone = '') {
  const dot = $('#status-dot');
  const label = $('#status-text');
  if (label) label.textContent = text;
  if (dot) dot.className = `dot ${tone}`;
}

function videoLabel(video) {
  return video.title || `Video ${video.videoId}`;
}

function playerStateName(code) {
  return ({ '-1': 'unstarted', 0: 'ended', 1: 'playing', 2: 'paused', 3: 'buffering', 5: 'cued' })[String(code)] || 'idle';
}

function safeCall(video, fn, fallback = null) {
  if (!video?.player || !video.ready) return fallback;
  try {
    return fn(video.player);
  } catch (error) {
    return fallback;
  }
}

function updateCounts() {
  const count = state.videos.length;
  $('#video-count-badge').textContent = `${count} / ${MAX_VIDEOS}`;
  $('#queue-count').textContent = String(count);
  $('#status-players').textContent = String(count);
  $('#queue-empty').hidden = count > 0;
  $('#stage-empty').hidden = count > 0;
  $('#status-opens').textContent = String(state.opened);
  const ready = state.videos.filter((video) => video.ready).length;
  const playing = state.videos.filter((video) => safeCall(video, (player) => player.getPlayerState() === 1, false)).length;
  const buffering = state.videos.filter((video) => safeCall(video, (player) => player.getPlayerState() === 3, false)).length;
  $('#status-playing').textContent = String(playing);
  $('#status-buffering').textContent = String(buffering);
  $$('[data-action="toggle"]').forEach((button) => {
    const video = state.videos.find((item) => item.uid === button.closest('.player')?.dataset.uid);
    const isPlaying = video ? safeCall(video, (player) => player.getPlayerState() === 1, false) : false;
    button.setAttribute('aria-label', isPlaying ? 'Pause' : 'Play');
    button.dataset.state = isPlaying ? 'playing' : 'paused';
  });
  if (count && ready === 0) setStatus('Loading players…', 'live');
  return { ready, playing, buffering };
}

/* ------------------------------------------------------------------ */
/* Player lifecycle                                                    */
/* ------------------------------------------------------------------ */

async function ensureYT() {
  if (!ytApiPromise) ytApiPromise = window.SyncLoomYT.load();
  return ytApiPromise;
}

function buildPlayerElement(video) {
  const template = $('#player-template');
  const el = template.content.firstElementChild.cloneNode(true);
  el.dataset.uid = video.uid;
  el.querySelector('.player-index').textContent = String(state.videos.indexOf(video) + 1);
  el.querySelector('.player-title').textContent = videoLabel(video);
  el.querySelector('.player-sub').textContent = 'YouTube · loading metadata';
  el.querySelector('[data-action="cue"]').value = video.cue ? formatClock(video.cue, { millis: true }) : '';
  el.querySelector('[data-action="rate"]').value = String(video.rate);
  el.querySelector('[data-action="volume"]').value = String(video.volume);
  if (video.loop) el.querySelector('[data-action="loop"]').classList.add('is-on');
  return el;
}

async function mountPlayer(video) {
  try {
    const YT = await ensureYT();
    if (!video.el || !video.el.isConnected) return;
    const mount = video.el.querySelector('.player-mount');
    const host = document.createElement('div');
    host.id = `yt-${video.uid}`;
    mount.replaceChildren(host);

    video.player = new YT.Player(host.id, {
      videoId: video.videoId,
      playerVars: {
        controls: 1,
        rel: 0,
        modestbranding: 1,
        playsinline: 1,
        enablejsapi: 1,
        origin: window.location.origin,
        start: Math.floor(video.cue || 0),
      },
      events: {
        onReady: (event) => onPlayerReady(video, event),
        onStateChange: (event) => onPlayerStateChange(video, event),
        onError: (event) => onPlayerError(video, event),
      },
    });
  } catch (error) {
    showPlayerError(video, error.message);
  }
}

function onPlayerReady(video, event) {
  const player = event.target;
  video.ready = true;
  video.status = 'ready';
  video.duration = player.getDuration() || video.duration || 0;
  try {
    player.setVolume(video.muted ? 0 : video.volume);
    if (video.muted) player.mute();
    player.setPlaybackRate(video.rate);
  } catch (error) { /* the player may not accept calls this early */ }
  if (video.cue > 0) {
    try { player.seekTo(video.cue, true); } catch (error) { /* ignore */ }
  }
  const overlay = video.el?.querySelector('.player-overlay');
  if (overlay) overlay.hidden = true;
  updatePlayerMeta(video);
  updateCounts();
  setStatus(`Ready: ${videoLabel(video)}`, 'ok');
  if (state.autoplay && !state.session.running && state.videos.length === 1) {
    player.playVideo();
  }
}

function onPlayerStateChange(video, event) {
  const code = event.data;
  video.status = playerStateName(code);
  const stateEl = video.el?.querySelector('[data-role="state"]');
  if (stateEl) stateEl.textContent = video.status;
  const bufferingEl = video.el?.querySelector('.player-buffering');
  if (bufferingEl) bufferingEl.hidden = code !== 3;

  if (code === 0) {
    const shouldLoop = video.loop || state.loopAll || (state.session.running && state.session.loop);
    if (shouldLoop) {
      try {
        video.player.seekTo(video.cue || 0, true);
        video.player.playVideo();
      } catch (error) { /* ignore */ }
      setStatus(`Looped ${videoLabel(video)}`, 'ok');
    } else {
      setStatus(`${videoLabel(video)} finished`, '');
    }
  }
  if (code === 1) video.el?.classList.add('is-active');
  else video.el?.classList.remove('is-active');
  updateCounts();
}

const ERROR_MESSAGES = {
  2: 'The video id is invalid.',
  5: 'The player cannot play this content in an HTML5 player.',
  100: 'The video is private, removed or does not exist.',
  101: 'The uploader does not allow this video to be embedded.',
  150: 'The uploader does not allow this video to be embedded.',
  153: 'The embed request was rejected (missing referrer). Try reloading the page.',
};

function onPlayerError(video, event) {
  const message = ERROR_MESSAGES[event.data] || `YouTube reported player error ${event.data}.`;
  video.status = 'error';
  showPlayerError(video, message);
}

function showPlayerError(video, message) {
  if (!video.el) return;
  const overlay = video.el.querySelector('.player-overlay');
  if (!overlay) return;
  overlay.hidden = false;
  overlay.classList.add('error');
  overlay.replaceChildren();
  const title = document.createElement('strong');
  title.textContent = 'This player cannot play';
  const detail = document.createElement('span');
  detail.textContent = message;
  const actions = document.createElement('div');
  actions.className = 'row';
  actions.style.justifyContent = 'center';
  const retry = document.createElement('button');
  retry.className = 'btn btn-sm';
  retry.type = 'button';
  retry.textContent = 'Reload player';
  retry.addEventListener('click', () => reloadPlayer(video));
  const open = document.createElement('a');
  open.className = 'btn btn-sm';
  open.href = watchUrl(video.videoId);
  open.target = '_blank';
  open.rel = 'noopener noreferrer';
  open.textContent = 'Open on YouTube';
  actions.append(retry, open);
  overlay.append(title, detail, actions);
  setStatus(`Player error: ${message}`, 'err');
  toast(message, 'error');
}

async function reloadPlayer(video) {
  if (!video.el) return;
  try { video.player?.destroy(); } catch (error) { /* ignore */ }
  video.player = null;
  video.ready = false;
  const overlay = video.el.querySelector('.player-overlay');
  overlay.hidden = false;
  overlay.classList.remove('error');
  overlay.replaceChildren();
  const spinner = document.createElement('div');
  spinner.className = 'spin';
  const label = document.createElement('span');
  label.textContent = 'Loading player…';
  overlay.append(spinner, label);
  await mountPlayer(video);
}

function updatePlayerMeta(video) {
  if (!video.el) return;
  const sub = video.el.querySelector('.player-sub');
  const parts = [];
  if (video.author) parts.push(video.author);
  if (video.duration) parts.push(formatClock(video.duration));
  if (video.viewCount) parts.push(`${formatCount(video.viewCount)} public views`);
  if (!parts.length) parts.push('YouTube');
  sub.textContent = parts.join(' · ');
  if (video.fetchedAt) {
    sub.title = `Public metadata from ${video.metaSource || 'YouTube'} as of ${new Date(video.fetchedAt).toLocaleString()}`;
  }
  const titleEl = video.el.querySelector('.player-title');
  titleEl.textContent = videoLabel(video);
  titleEl.title = videoLabel(video);
}

function formatCount(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return String(value);
  if (n >= 1e9) return `${(n / 1e9).toFixed(n >= 1e10 ? 0 : 1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(n >= 1e4 ? 0 : 1)}K`;
  return String(n);
}

/* ------------------------------------------------------------------ */
/* Adding and removing videos                                          */
/* ------------------------------------------------------------------ */

async function addVideo({ videoId, cue = 0, title = '', author = '', loop = false, volume = 100, rate = 1, muted = false }, { silent = false } = {}) {
  if (!extractVideoId(videoId)) {
    toast('That video id is not valid.', 'error');
    return null;
  }
  if (state.videos.length >= MAX_VIDEOS) {
    toast(`The stage holds ${MAX_VIDEOS} videos. Remove one before adding another.`, 'warn');
    return null;
  }
  const video = {
    uid: uid(),
    videoId,
    cue: Number.isFinite(cue) && cue >= 0 ? cue : 0,
    title,
    author,
    loop: Boolean(loop),
    volume: Math.min(100, Math.max(0, Number(volume) || 0)),
    muted: Boolean(muted),
    rate: PLAYBACK_RATES.includes(Number(rate)) ? Number(rate) : 1,
    duration: 0,
    viewCount: null,
    fetchedAt: null,
    metaSource: '',
    ready: false,
    status: 'loading',
    player: null,
    el: null,
  };
  state.videos.push(video);
  state.opened = Math.min(MAX_OPENED, state.opened + 1);

  const el = buildPlayerElement(video);
  video.el = el;
  $('#stage-grid').appendChild(el);
  bindPlayerControls(video);
  applyOrder();
  renderQueue();
  updateCounts();
  saveSession();
  setStatus(`Loading ${videoId}…`, 'live');

  mountPlayer(video);
  refreshMetadata([videoId]);
  if (!silent) toast(`Added ${videoId}`, 'success', 2200);
  return video;
}

function bindPlayerControls(video) {
  const el = video.el;
  el.addEventListener('click', (event) => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'remove') {
      removeVideo(video.uid);
      return;
    }
    if (action === 'toggle') {
      const playing = safeCall(video, (player) => player.getPlayerState() === 1, false);
      if (playing) safeCall(video, (player) => player.pauseVideo());
      else safeCall(video, (player) => player.playVideo());
      setTimeout(updateCounts, 120);
      return;
    }
    if (action === 'mute') {
      setMuted(video, !video.muted);
      return;
    }
    if (action === 'loop') {
      video.loop = !video.loop;
      button.classList.toggle('is-on', video.loop);
      updateLoopBadge();
      saveSession();
      toast(video.loop ? 'Loop on for this video' : 'Loop off for this video', 'info', 1800);
      return;
    }
    if (action === 'set-cue') {
      setCueFromPlayhead(video);
      return;
    }
    if (action === 'test-cue') {
      testSingleCue(video);
      return;
    }
    if (action === 'seek-cue') {
      seekToCue(video, false);
      toast(`Seeked to ${formatClock(video.cue, { millis: true })}`, 'info', 1600);
    }
  });

  el.querySelector('[data-action="volume"]').addEventListener('input', (event) => {
    const value = Number(event.target.value);
    video.volume = value;
    video.muted = value === 0;
    safeCall(video, (player) => {
      player.setVolume(value);
      if (value === 0) player.mute();
      else player.unMute();
    });
    updateMuteIcon(video);
    saveSession();
  });

  el.querySelector('[data-action="rate"]').addEventListener('change', (event) => {
    const rate = Number(event.target.value);
    if (!PLAYBACK_RATES.includes(rate)) return;
    video.rate = rate;
    safeCall(video, (player) => player.setPlaybackRate(rate));
    saveSession();
    toast(`Speed ${rate}× for ${videoLabel(video)}`, 'info', 1600);
  });

  el.querySelector('[data-action="cue"]').addEventListener('change', (event) => {
    const seconds = parseTimecode(event.target.value);
    if (seconds === null) {
      toast('Use a timestamp such as 1:02.500 or 62.5', 'error');
      event.target.value = video.cue ? formatClock(video.cue, { millis: true }) : '';
      return;
    }
    video.cue = seconds;
    event.target.value = formatClock(seconds, { millis: true });
    saveSession();
  });
}

function updateMuteIcon(video) {
  const button = video.el?.querySelector('[data-action="mute"]');
  if (!button) return;
  button.setAttribute('aria-label', video.muted ? 'Unmute' : 'Mute');
  button.classList.toggle('is-on', video.muted);
  button.title = video.muted ? 'Unmute' : 'Mute';
}

function setMuted(video, muted) {
  video.muted = muted;
  safeCall(video, (player) => (muted ? player.mute() : player.unMute()));
  if (!muted) {
    video.volume = video.volume || 100;
    safeCall(video, (player) => player.setVolume(video.volume));
    if (state.sharedAudio) {
      state.videos.forEach((other) => {
        if (other !== video && !other.muted) {
          other.muted = true;
          safeCall(other, (player) => player.mute());
          updateMuteIcon(other);
        }
      });
    }
  }
  updateMuteIcon(video);
  saveSession();
}

function setCueFromPlayhead(video) {
  const time = safeCall(video, (player) => player.getCurrentTime(), null);
  if (time === null) {
    toast('The player is not ready yet.', 'warn');
    return;
  }
  video.cue = Math.round(time * 1000) / 1000;
  const input = video.el.querySelector('[data-action="cue"]');
  if (input) input.value = formatClock(video.cue, { millis: true });
  saveSession();
  setStatus(`Cue set to ${formatClock(video.cue, { millis: true })} for ${videoLabel(video)}`, 'ok');
  toast(`Cue ${formatClock(video.cue, { millis: true })}`, 'success', 2000);
}

function removeVideo(uidValue) {
  const index = state.videos.findIndex((video) => video.uid === uidValue);
  if (index === -1) return;
  const [video] = state.videos.splice(index, 1);
  try { video.player?.destroy(); } catch (error) { /* ignore */ }
  video.el?.remove();
  renderQueue();
  renumberPlayers();
  updateCounts();
  saveSession();
  setStatus(state.videos.length ? `Removed ${videoLabel(video)}` : 'Ready. Add a video to begin.', '');
}

function clearAll() {
  if (!state.videos.length) return;
  const count = state.videos.length;
  state.videos.forEach((video) => {
    try { video.player?.destroy(); } catch (error) { /* ignore */ }
    video.el?.remove();
  });
  state.videos = [];
  renderQueue();
  updateCounts();
  updateLoopBadge();
  stopSession('cleared', { silent: true });
  saveSession();
  setStatus(`Removed ${count} player(s). Ready.`, '');
  toast('All videos removed', 'info', 2000);
}

function renumberPlayers() {
  state.videos.forEach((video, index) => {
    const badge = video.el?.querySelector('.player-index');
    if (badge) badge.textContent = String(index + 1);
    if (video.el) video.el.style.order = String(index);
  });
}

function applyOrder() {
  state.videos.forEach((video, index) => {
    if (video.el) video.el.style.order = String(index);
  });
}

/* ------------------------------------------------------------------ */
/* Queue rendering and reordering                                      */
/* ------------------------------------------------------------------ */

function renderQueue() {
  const list = $('#queue-list');
  if (!list) return;
  list.replaceChildren();
  state.videos.forEach((video, index) => {
    const item = document.createElement('div');
    item.className = 'queue-item';
    item.draggable = true;
    item.dataset.uid = video.uid;

    const handle = document.createElement('span');
    handle.className = 'drag-handle';
    handle.setAttribute('aria-hidden', 'true');
    handle.textContent = '⠿';

    const thumb = document.createElement('img');
    thumb.className = 'queue-thumb';
    thumb.src = `https://i.ytimg.com/vi/${video.videoId}/default.jpg`;
    thumb.alt = '';
    thumb.loading = 'lazy';
    thumb.width = 46;
    thumb.height = 26;
    thumb.addEventListener('error', () => { thumb.style.visibility = 'hidden'; }, { once: true });

    const titles = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'queue-title';
    title.textContent = videoLabel(video);
    title.title = videoLabel(video);
    const sub = document.createElement('div');
    sub.className = 'queue-sub';
    sub.textContent = `${video.cue ? formatClock(video.cue, { millis: true }) : '0:00.000'}${video.loop ? ' · loop' : ''}`;
    titles.append(title, sub);

    const actions = document.createElement('div');
    actions.className = 'queue-actions';
    const up = document.createElement('button');
    up.className = 'icon-btn';
    up.type = 'button';
    up.title = 'Move up';
    up.setAttribute('aria-label', `Move ${videoLabel(video)} up`);
    up.textContent = '↑';
    up.addEventListener('click', () => reorder(index, index - 1));
    const down = document.createElement('button');
    down.className = 'icon-btn';
    down.type = 'button';
    down.title = 'Move down';
    down.setAttribute('aria-label', `Move ${videoLabel(video)} down`);
    down.textContent = '↓';
    down.addEventListener('click', () => reorder(index, index + 1));
    const remove = document.createElement('button');
    remove.className = 'icon-btn';
    remove.type = 'button';
    remove.title = 'Remove';
    remove.setAttribute('aria-label', `Remove ${videoLabel(video)}`);
    remove.textContent = '×';
    remove.addEventListener('click', () => removeVideo(video.uid));
    actions.append(up, down, remove);

    item.append(handle, thumb, titles, actions);
    bindDrag(item, video);
    list.appendChild(item);
  });
}

function bindDrag(item, video) {
  item.addEventListener('dragstart', (event) => {
    item.classList.add('dragging');
    event.dataTransfer.setData('text/plain', video.uid);
    event.dataTransfer.effectAllowed = 'move';
  });
  item.addEventListener('dragend', () => {
    item.classList.remove('dragging');
    $$('.queue-item').forEach((node) => node.classList.remove('drop-target'));
  });
  item.addEventListener('dragover', (event) => {
    event.preventDefault();
    item.classList.add('drop-target');
  });
  item.addEventListener('dragleave', () => item.classList.remove('drop-target'));
  item.addEventListener('drop', (event) => {
    event.preventDefault();
    item.classList.remove('drop-target');
    const fromUid = event.dataTransfer.getData('text/plain');
    if (!fromUid || fromUid === video.uid) return;
    const from = state.videos.findIndex((v) => v.uid === fromUid);
    const to = state.videos.findIndex((v) => v.uid === video.uid);
    if (from === -1 || to === -1) return;
    reorder(from, to);
  });
}

function reorder(from, to) {
  if (to < 0 || to >= state.videos.length || from === to) return;
  const [moved] = state.videos.splice(from, 1);
  state.videos.splice(to, 0, moved);
  renumberPlayers();
  renderQueue();
  saveSession();
  setStatus('Order updated', 'ok');
}

/* ------------------------------------------------------------------ */
/* Video sources                                                       */
/* ------------------------------------------------------------------ */

function parseLinks(raw) {
  const tokens = String(raw || '')
    .split(/[\s,]+/)
    .map((token) => token.trim())
    .filter(Boolean);
  const valid = [];
  const invalid = [];
  for (const token of tokens) {
    const result = normalizeVideoInput(token);
    if (result.ok) valid.push(result);
    else invalid.push(token);
  }
  return { valid, invalid };
}

async function addFromText(raw, { clear = true } = {}) {
  const { valid, invalid } = parseLinks(raw);
  const errorEl = $('#url-error');
  if (!valid.length) {
    errorEl.textContent = invalid.length
      ? `Not a usable YouTube link: ${invalid[0].slice(0, 80)}`
      : 'Paste at least one YouTube link.';
    return 0;
  }
  errorEl.textContent = invalid.length ? `${invalid.length} entry was skipped because it is not a YouTube link.` : '';
  let added = 0;
  for (const entry of valid) {
    const video = await addVideo({ videoId: entry.videoId, cue: entry.startAt || 0 }, { silent: true });
    if (video) added += 1;
  }
  if (clear) $('#url-input').value = '';
  if (added) {
    toast(`Added ${added} video${added === 1 ? '' : 's'}`, 'success', 2200);
    setStatus(`${added} player(s) added. Set a cue in each player, then press Sync all.`, 'ok');
  }
  return added;
}

function renderResults(container, items, { emptyMessage, source }) {
  container.replaceChildren();
  if (!items.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';
    empty.textContent = emptyMessage || 'No results.';
    container.appendChild(empty);
    return;
  }
  const addAll = document.createElement('button');
  addAll.className = 'btn btn-sm btn-block';
  addAll.type = 'button';
  addAll.textContent = `Add all ${items.length} results`;
  addAll.addEventListener('click', async () => {
    addAll.disabled = true;
    let added = 0;
    for (const item of items) {
      const video = await addVideo({ videoId: item.videoId, cue: 0, title: item.title, author: item.author }, { silent: true });
      if (video) added += 1;
    }
    addAll.textContent = `Added ${added}`;
    toast(`Added ${added} video${added === 1 ? '' : 's'}`, 'success');
  });
  container.appendChild(addAll);

  for (const item of items) {
    const row = document.createElement('div');
    row.className = 'result-item';
    const img = document.createElement('img');
    img.className = 'result-thumb';
    img.src = item.thumbnail || `https://i.ytimg.com/vi/${item.videoId}/mqdefault.jpg`;
    img.alt = '';
    img.loading = 'lazy';
    const info = document.createElement('div');
    const title = document.createElement('div');
    title.className = 'result-title';
    title.textContent = item.title || item.videoId;
    const meta = document.createElement('div');
    meta.className = 'result-meta';
    const bits = [item.author, item.viewLabel, item.durationLabel, item.publishedLabel].filter(Boolean);
    meta.textContent = bits.join(' · ') || item.videoId;
    info.append(title, meta);
    const add = document.createElement('button');
    add.className = 'btn btn-sm';
    add.type = 'button';
    add.textContent = 'Add';
    add.addEventListener('click', async () => {
      add.disabled = true;
      await addVideo({ videoId: item.videoId, title: item.title, author: item.author });
      add.textContent = 'Added';
    });
    row.append(img, info, add);
    container.appendChild(row);
  }
  if (source === 'unavailable') {
    const note = document.createElement('p');
    note.className = 'hint';
    note.textContent = 'Search is temporarily unavailable. Pasting links always works.';
    container.appendChild(note);
  }
}

async function runSearch() {
  const query = $('#search-input').value.trim();
  const container = $('#search-results');
  if (!query) {
    toast('Enter a search term.', 'warn');
    return;
  }
  container.replaceChildren();
  const loading = document.createElement('p');
  loading.className = 'hint';
  loading.textContent = 'Searching…';
  container.appendChild(loading);
  try {
    const response = await fetch(`/api/youtube/search?q=${encodeURIComponent(query)}&limit=12`);
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || 'Search failed.');
    renderResults(container, data.items || [], { source: data.source, emptyMessage: data.warning || 'No results.' });
  } catch (error) {
    container.replaceChildren();
    const message = document.createElement('p');
    message.className = 'hint';
    message.textContent = `${error.message} You can still paste links directly.`;
    container.appendChild(message);
  }
}

async function runChannel() {
  const query = $('#channel-input').value.trim();
  const container = $('#channel-results');
  if (!query) {
    toast('Enter a channel handle, URL or id.', 'warn');
    return;
  }
  container.replaceChildren();
  const loading = document.createElement('p');
  loading.className = 'hint';
  loading.textContent = 'Loading uploads…';
  container.appendChild(loading);
  try {
    const response = await fetch(`/api/youtube/channel?q=${encodeURIComponent(query)}`);
    const data = await response.json();
    if (!data.ok) throw new Error(data.message || 'Channel lookup failed.');
    const items = (data.videos || []).map((video) => ({
      videoId: video.videoId,
      title: video.title,
      author: data.channelTitle,
      viewLabel: video.views ? `${formatCount(video.views)} views` : '',
      publishedLabel: video.published ? new Date(video.published).toLocaleDateString() : '',
      thumbnail: video.thumbnail,
    }));
    renderResults(container, items, { emptyMessage: 'This channel has no public uploads in its feed.' });
  } catch (error) {
    container.replaceChildren();
    const message = document.createElement('p');
    message.className = 'hint';
    message.textContent = error.message;
    container.appendChild(message);
  }
}

async function refreshMetadata(ids) {
  const unique = [...new Set(ids.filter(Boolean))];
  if (!unique.length) return;
  try {
    const response = await fetch(`/api/youtube/metadata?ids=${encodeURIComponent(unique.join(','))}`);
    if (!response.ok) return;
    const data = await response.json();
    if (!data.ok) return;
    let changed = false;
    for (const video of state.videos) {
      const meta = data.metadata?.[video.videoId];
      if (!meta || meta.error) continue;
      if (meta.title) video.title = meta.title;
      if (meta.author) video.author = meta.author;
      if (meta.durationSeconds) video.duration = meta.durationSeconds;
      if (meta.viewCount) video.viewCount = meta.viewCount;
      video.fetchedAt = meta.fetchedAt || new Date().toISOString();
      video.metaSource = meta.source || '';
      updatePlayerMeta(video);
      changed = true;
    }
    if (changed) renderQueue();
  } catch (error) {
    // Metadata is a progressive enhancement; playback works without it.
  }
}

/* ------------------------------------------------------------------ */
/* Transport and synchronisation                                       */
/* ------------------------------------------------------------------ */

const readyVideos = () => state.videos.filter((video) => video.ready && video.player);

function playAll() {
  const videos = readyVideos();
  if (!videos.length) {
    toast('Add a video first.', 'warn');
    return;
  }
  videos.forEach((video) => safeCall(video, (player) => player.playVideo()));
  setStatus(`Playing ${videos.length} player(s)`, 'ok');
  setTimeout(updateCounts, 200);
}

function pauseAll({ silent = false } = {}) {
  readyVideos().forEach((video) => safeCall(video, (player) => player.pauseVideo()));
  if (!silent) setStatus('Paused', '');
  setTimeout(updateCounts, 200);
}

function stopAll() {
  readyVideos().forEach((video) => {
    safeCall(video, (player) => player.pauseVideo());
    safeCall(video, (player) => player.seekTo(0, true));
  });
  setStatus('Stopped and rewound to 0:00', '');
  setTimeout(updateCounts, 200);
}

function muteAll() {
  state.videos.forEach((video) => setMuted(video, true));
  setStatus('All players muted', '');
}

function unmuteAll() {
  state.videos.forEach((video, index) => setMuted(video, index !== 0 && state.sharedAudio));
  setStatus(state.sharedAudio ? 'First player unmuted (shared audio)' : 'All players unmuted', '');
}

function restartAll() {
  const videos = readyVideos();
  if (!videos.length) {
    toast('Add a video first.', 'warn');
    return;
  }
  videos.forEach((video) => {
    safeCall(video, (player) => {
      player.seekTo(video.cue || 0, true);
      player.playVideo();
    });
  });
  setStatus(`Restarted ${videos.length} player(s) from their cues`, 'ok');
}

function seekToCue(video, play) {
  if (!video.ready) return;
  safeCall(video, (player) => player.seekTo(video.cue || 0, true));
  if (play) safeCall(video, (player) => player.playVideo());
}

function waitForCue(video, timeoutMs) {
  return new Promise((resolve) => {
    const started = performance.now();
    const poll = () => {
      const time = safeCall(video, (player) => player.getCurrentTime(), null);
      if (time !== null && Math.abs(time - (video.cue || 0)) <= 0.6) {
        resolve(true);
        return;
      }
      if (performance.now() - started > timeoutMs) {
        resolve(false);
        return;
      }
      setTimeout(poll, 120);
    };
    poll();
  });
}

function waitForPlaying(video, timeoutMs, origin) {
  return new Promise((resolve) => {
    const started = performance.now();
    const poll = () => {
      const playerState = safeCall(video, (player) => player.getPlayerState(), -1);
      if (playerState === 1) {
        resolve(performance.now() - origin);
        return;
      }
      if (performance.now() - started > timeoutMs) {
        resolve(Number.NaN);
        return;
      }
      setTimeout(poll, 60);
    };
    poll();
  });
}

async function syncAll({ play = true, announce = true } = {}) {
  const token = (state.syncToken += 1);
  const videos = readyVideos();
  if (!videos.length) {
    toast('Add a video first.', 'warn');
    return null;
  }
  if (videos.length < state.videos.length) {
    toast('Some players are still loading and were skipped.', 'warn', 3000);
  }
  videos.forEach((video) => {
    safeCall(video, (player) => player.pauseVideo());
    safeCall(video, (player) => player.seekTo(video.cue || 0, true));
  });
  setStatus(`Aligning ${videos.length} player(s) to their cues…`, 'live');

  const aligned = await Promise.all(videos.map((video) => waitForCue(video, 3500)));
  if (token !== state.syncToken) return null;
  const alignedCount = aligned.filter(Boolean).length;

  if (!play) {
    setStatus(`Seeked ${alignedCount}/${videos.length} players to their cues.`, 'ok');
    return { videos, alignedCount };
  }

  const origin = performance.now();
  videos.forEach((video) => safeCall(video, (player) => player.playVideo()));
  let latencies = await Promise.all(videos.map((video) => waitForPlaying(video, 7000, origin)));

  const stalled = videos.filter((video, index) => !Number.isFinite(latencies[index]));
  if (stalled.length && token === state.syncToken) {
    setStatus(`${stalled.length} player(s) have not started yet. Retrying…`, 'warn');
    await sleep(900);
    stalled.forEach((video) => safeCall(video, (player) => player.playVideo()));
    const retry = await Promise.all(stalled.map((video) => waitForPlaying(video, 5000, origin)));
    let cursor = 0;
    latencies = videos.map((value, index) => (Number.isFinite(value) ? value : retry[cursor++] ?? value));
  }
  if (token !== state.syncToken) return null;

  const measured = latencies.filter((value) => Number.isFinite(value));
  const startedCount = measured.length;
  const worst = measured.length ? Math.max(...measured) : Number.NaN;
  const allStarted = startedCount === videos.length;

  let message;
  let tone;
  if (!startedCount) {
    message = 'Sync was issued, but no player reported playback. Press play inside a player and try again.';
    tone = 'warn';
  } else if (!allStarted) {
    message = `Synced ${startedCount} of ${videos.length} players · ${videos.length - startedCount} did not start (buffering or blocked by the browser)`;
    tone = 'warn';
  } else if (worst > 1500) {
    message = `Synced ${startedCount}/${videos.length} players · slowest start +${(worst / 1000).toFixed(2)}s (buffering)`;
    tone = 'warn';
  } else {
    message = `Synced ${startedCount}/${videos.length} players · slowest start +${(worst / 1000).toFixed(2)}s`;
    tone = 'ok';
  }
  setStatus(message, tone);
  if (announce) toast(message, tone === 'ok' ? 'success' : 'warn', 5200);
  updateCounts();
  return { videos, alignedCount, startedCount, worst };
}

async function testAudio() {
  if (state.testing) {
    state.cancelTest = true;
    setStatus('Stopping the audio test…', 'warn');
    return;
  }
  const videos = readyVideos();
  if (!videos.length) {
    toast('Add a video first.', 'warn');
    return;
  }
  state.testing = true;
  state.cancelTest = false;
  const button = $('#test-audio-btn');
  const original = button.innerHTML;
  button.innerHTML = 'Stop test';
  button.classList.add('btn-danger');
  const previous = videos.map((video) => video.muted);

  for (let index = 0; index < videos.length; index += 1) {
    if (state.cancelTest) break;
    const video = videos[index];
    videos.forEach((other) => safeCall(other, (player) => player.mute()));
    safeCall(video, (player) => {
      player.unMute();
      player.setVolume(video.volume || 100);
      player.seekTo(video.cue || 0, true);
      player.playVideo();
    });
    video.el?.classList.add('is-active');
    setStatus(`Audio test ${index + 1}/${videos.length}: ${videoLabel(video)}`, 'live');
    await sleep(4000);
    safeCall(video, (player) => player.pauseVideo());
    video.el?.classList.remove('is-active');
  }

  videos.forEach((video, index) => {
    video.muted = previous[index];
    safeCall(video, (player) => (previous[index] ? player.mute() : player.unMute()));
    updateMuteIcon(video);
  });
  state.testing = false;
  state.cancelTest = false;
  button.innerHTML = original;
  button.classList.remove('btn-danger');
  setStatus('Audio test finished. Compare the cue moments, then press Sync all.', 'ok');
}

async function testSingleCue(video) {
  if (!video.ready) {
    toast('That player is still loading.', 'warn');
    return;
  }
  const previous = state.videos.map((other) => ({ video: other, muted: other.muted }));
  state.videos.forEach((other) => safeCall(other, (player) => player.mute()));
  safeCall(video, (player) => {
    player.unMute();
    player.setVolume(video.volume || 100);
    player.seekTo(video.cue || 0, true);
    player.playVideo();
  });
  video.el?.classList.add('is-active');
  setStatus(`Testing audio: ${videoLabel(video)} at ${formatClock(video.cue, { millis: true })}`, 'live');
  await sleep(4000);
  safeCall(video, (player) => player.pauseVideo());
  video.el?.classList.remove('is-active');
  previous.forEach(({ video: other, muted }) => {
    other.muted = muted;
    safeCall(other, (player) => (muted ? player.mute() : player.unMute()));
    updateMuteIcon(other);
  });
  setStatus('Cue test finished.', 'ok');
}

async function testSync() {
  const result = await syncAll({ play: true, announce: false });
  if (!result) return;
  await sleep(2500);
  const active = readyVideos().filter((video) => safeCall(video, (player) => player.getPlayerState() === 1, false));
  if (active.length < 2) {
    toast('Fewer than two players were playing, so spread could not be measured.', 'warn');
    return;
  }
  const progress = active.map((video) => safeCall(video, (player) => player.getCurrentTime(), 0) - (video.cue || 0));
  const spread = Math.max(...progress) - Math.min(...progress);
  const message = `Sync test: ${active.length} players, max spread ${spread.toFixed(2)}s`;
  setStatus(message, spread <= 0.5 ? 'ok' : 'warn');
  toast(
    spread <= 0.5
      ? `${message}. Players are tightly aligned.`
      : `${message}. One or more players are buffering; run it again when the network settles.`,
    spread <= 0.5 ? 'success' : 'warn',
    6500,
  );
}

/* ------------------------------------------------------------------ */
/* Session timer                                                       */
/* ------------------------------------------------------------------ */

function clampInt(value, min, max) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n)) return min;
  return Math.min(max, Math.max(min, n));
}

function readSessionInputs() {
  const hours = clampInt($('#session-h').value, 0, 23);
  const minutes = clampInt($('#session-m').value, 0, 59);
  const seconds = clampInt($('#session-s').value, 0, 59);
  return hours * 3600 + minutes * 60 + seconds;
}

function updateCountdown(ms) {
  const el = $('#countdown');
  if (!el) return;
  if (ms === null) {
    el.textContent = '—';
    el.className = 'countdown';
    return;
  }
  const total = Math.ceil(ms / 1000);
  el.textContent = formatClock(total, { padHours: true });
  el.className = `countdown${total <= 30 ? ' low' : ''}`;
}

function startSession() {
  if (!state.videos.length) {
    toast('Add videos before starting a session.', 'warn');
    return;
  }
  const seconds = readSessionInputs();
  if (seconds < 5) {
    toast('Set a session length of at least 5 seconds.', 'warn');
    return;
  }
  state.session.durationSec = seconds;
  state.session.endsAt = Date.now() + seconds * 1000;
  state.session.running = true;
  state.session.completed = false;
  state.session.loop = $('#session-loop').checked;
  $('#session-start').disabled = true;
  $('#session-stop').disabled = false;
  setStatus(`Session running · ${formatClock(seconds)}`, 'live');
  toast(`Session started · ${formatClock(seconds)}`, 'success');
  syncAll({ play: true, announce: false });
}

function stopSession(reason = 'user', { silent = false } = {}) {
  const wasRunning = state.session.running;
  state.session.running = false;
  $('#session-start').disabled = false;
  $('#session-stop').disabled = true;
  if (reason === 'completed') {
    state.session.completed = true;
    pauseAll({ silent: true });
    updateCountdown(0);
    $('#countdown').className = 'countdown done';
    setStatus('Session complete. Every player was stopped at the end of the timed session.', 'ok');
    if (!silent) toast('Session complete', 'success', 6000);
    return;
  }
  if (wasRunning) pauseAll({ silent: true });
  updateCountdown(null);
  if (wasRunning && !silent) setStatus('Session stopped.', '');
}

function resetSession() {
  stopSession('reset', { silent: true });
  $('#session-h').value = '0';
  $('#session-m').value = '10';
  $('#session-s').value = '0';
  updateCountdown(null);
  setStatus('Session timer reset.', '');
}

function updateLoopBadge() {
  const badge = $('#loop-status');
  if (!badge) return;
  const perVideo = state.videos.filter((video) => video.loop).length;
  if (state.loopAll) {
    badge.textContent = 'Loop: all';
    badge.className = 'badge badge-accent';
  } else if (perVideo) {
    badge.textContent = `Loop: ${perVideo} video${perVideo === 1 ? '' : 's'}`;
    badge.className = 'badge badge-info';
  } else {
    badge.textContent = 'Loop off';
    badge.className = 'badge';
  }
}

/* ------------------------------------------------------------------ */
/* Ticker: times, drift, countdown                                     */
/* ------------------------------------------------------------------ */

function startTicker() {
  if (ticker) return;
  ticker = setInterval(() => {
    state.videos.forEach((video) => {
      const timeEl = video.el?.querySelector('[data-role="time"]');
      if (!timeEl) return;
      const current = safeCall(video, (player) => player.getCurrentTime(), 0);
      const duration = safeCall(video, (player) => player.getDuration(), video.duration || 0);
      timeEl.textContent = `${formatClock(current)} / ${formatClock(duration)}`;
    });

    const active = state.videos.filter(
      (video) => video.ready && safeCall(video, (player) => player.getPlayerState() === 1, false),
    );
    if (active.length >= 2) {
      const progress = active.map((video) => safeCall(video, (player) => player.getCurrentTime(), 0) - (video.cue || 0));
      const spread = Math.max(...progress) - Math.min(...progress);
      $('#status-drift').textContent = `${spread.toFixed(2)}s`;
      if (state.driftCorrection && spread > 1.0 && Date.now() - state.lastDriftFix > 4000) {
        const minIndex = progress.indexOf(Math.min(...progress));
        const laggard = active[minIndex];
        state.lastDriftFix = Date.now();
        safeCall(laggard, (player) => player.seekTo(Math.max(...progress) + (laggard.cue || 0), true));
        setStatus(`Corrected ${spread.toFixed(2)}s of drift on ${videoLabel(laggard)}`, 'warn');
      }
    } else {
      $('#status-drift').textContent = '—';
    }

    updateCounts();

    if (state.session.running) {
      const remaining = state.session.endsAt - Date.now();
      if (remaining <= 0) stopSession('completed');
      else updateCountdown(remaining);
    }
  }, 500);
}

/* ------------------------------------------------------------------ */
/* Persistence                                                         */
/* ------------------------------------------------------------------ */

let saveTimer = null;

function serializeState() {
  return {
    savedAt: Date.now(),
    title: state.title,
    layout: state.layout,
    loopAll: state.loopAll,
    sharedAudio: state.sharedAudio,
    sessionSeconds: readSessionInputs(),
    sessionLoop: $('#session-loop')?.checked !== false,
    videos: state.videos.map((video) => ({
      videoId: video.videoId,
      cue: video.cue,
      title: video.title,
      author: video.author,
      loop: video.loop,
      volume: video.volume,
      rate: video.rate,
      muted: video.muted,
    })),
  };
}

function saveSession(immediate = false) {
  const write = () => {
    try {
      const payload = serializeState();
      if (!payload.videos.length) localStorage.removeItem(STORAGE_KEY);
      else localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch (error) {
      // Storage can be full or blocked; the session still works in memory.
    }
  };
  if (immediate) {
    clearTimeout(saveTimer);
    write();
    return;
  }
  clearTimeout(saveTimer);
  saveTimer = setTimeout(write, 400);
}

function offerRestore() {
  let saved = null;
  try {
    saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null');
  } catch (error) {
    saved = null;
  }
  if (!saved?.videos?.length) return;
  const button = $('#restore-btn');
  const hint = $('#restore-hint');
  button.hidden = false;
  hint.hidden = false;
  hint.textContent = `${saved.videos.length} video${saved.videos.length === 1 ? '' : 's'} saved ${new Date(saved.savedAt).toLocaleString()}`;
  button.onclick = async () => {
    button.hidden = true;
    hint.hidden = true;
    await applySession({
      title: saved.title,
      layout: saved.layout,
      loopAll: saved.loopAll,
      sharedAudio: saved.sharedAudio,
      session: { durationSec: saved.sessionSeconds || 0, loop: saved.sessionLoop !== false },
      videos: saved.videos,
    }, { announce: false });
    toast('Previous session restored', 'success');
  };
}

/* ------------------------------------------------------------------ */
/* Layout and session application                                      */
/* ------------------------------------------------------------------ */

function applyLayout() {
  const grid = $('#stage-grid');
  if (grid) grid.dataset.layout = state.layout;
  const select = $('#layout-select');
  if (select) select.value = state.layout;
}

function setLayout(layout) {
  if (!LAYOUTS.includes(String(layout))) return;
  state.layout = String(layout);
  applyLayout();
  saveSession();
}

async function applySession(session, { announce = true } = {}) {
  state.videos.forEach((video) => {
    try { video.player?.destroy(); } catch (error) { /* ignore */ }
    video.el?.remove();
  });
  state.videos = [];
  renderQueue();

  state.title = session.title || '';
  state.layout = LAYOUTS.includes(String(session.layout)) ? String(session.layout) : 'auto';
  state.loopAll = Boolean(session.loopAll);
  state.sharedAudio = Boolean(session.sharedAudio);
  const duration = Number(session.session?.durationSec) || 0;

  $('#session-title').value = state.title;
  $('#loop-all-toggle').checked = state.loopAll;
  $('#shared-audio-toggle').checked = state.sharedAudio;
  $('#session-loop').checked = session.session?.loop !== false;
  $('#session-h').value = String(Math.floor(duration / 3600));
  $('#session-m').value = String(Math.floor((duration % 3600) / 60));
  $('#session-s').value = String(duration % 60);
  applyLayout();
  updateLoopBadge();
  updateCountdown(null);

  for (const entry of session.videos || []) {
    await addVideo(entry, { silent: true });
  }
  updateCounts();
  saveSession();
  if (announce) setStatus(`Loaded session with ${state.videos.length} video(s).`, 'ok');
}

/* ------------------------------------------------------------------ */
/* Sharing                                                             */
/* ------------------------------------------------------------------ */

function currentPayload() {
  return {
    version: SESSION_VERSION,
    title: state.title,
    layout: state.layout,
    loopAll: state.loopAll,
    sharedAudio: state.sharedAudio,
    session: { durationSec: readSessionInputs(), loop: $('#session-loop').checked },
    videos: state.videos.map((video) => ({
      videoId: video.videoId,
      cue: video.cue,
      title: video.title,
      loop: video.loop,
      volume: video.volume,
      rate: video.rate,
    })),
  };
}

function extractShareId(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (/^[a-z2-9]{10}$/.test(raw)) return raw;
  try {
    const url = new URL(raw, window.location.origin);
    const param = url.searchParams.get('s');
    if (param && /^[a-z2-9]{10}$/.test(param)) return param;
    const match = url.pathname.match(/\/s\/([a-z2-9]{10})/);
    return match ? match[1] : null;
  } catch (error) {
    return null;
  }
}

async function createShare() {
  if (!state.videos.length) {
    toast('Add at least one video before creating a link.', 'warn');
    return;
  }
  const button = $('#share-btn');
  button.disabled = true;
  try {
    const response = await fetch('/api/share', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(currentPayload()),
    });
    const data = await response.json();
    if (!response.ok) {
      throw new Error((data.errors && data.errors[0]) || data.message || 'The session could not be shared.');
    }
    $('#share-url').value = data.url;
    $('#copy-share-btn').disabled = false;
    $('#share-status').textContent = 'Link ready. The session travels inside the link, so it keeps working after restarts and on any host.';
    window.history.replaceState(null, '', `#s=${data.code || ''}`);
    toast('Share link created', 'success');
  } catch (error) {
    // Static hosting without an API: pack the session into the link in the browser.
    const fallback = buildLocalShare();
    if (fallback) {
      $('#share-url').value = fallback;
      $('#copy-share-btn').disabled = false;
      $('#share-status').textContent = 'Link ready (built in your browser). It carries the whole session.';
      window.history.replaceState(null, '', fallback.slice(fallback.indexOf('#s=')));
      toast('Share link created', 'success');
    } else {
      toast(error.message, 'error');
    }
  } finally {
    button.disabled = false;
  }
}

function buildLocalShare() {
  try {
    const code = encodeShare(currentPayload());
    if (!decodeShare(code).ok) return null;
    return `${window.location.origin}/multi-view#s=${code}`;
  } catch (error) {
    return null;
  }
}

function extractShareCode(input) {
  const raw = String(input || '').trim();
  if (!raw) return null;
  if (raw.startsWith('v1.')) return raw;
  const hashMatch = raw.match(/#s=(v1\.[A-Za-z0-9_-]+)/);
  if (hashMatch) return hashMatch[1];
  try {
    const url = new URL(raw, window.location.origin);
    const param = url.searchParams.get('s');
    if (param && param.startsWith('v1.')) return param;
  } catch (error) {
    return null;
  }
  return null;
}

async function loadShare(input, { announce = true } = {}) {
  const code = extractShareCode(input);
  if (code) {
    const decoded = decodeShare(code);
    if (!decoded.ok) {
      toast(decoded.errors[0] || 'That share link could not be read.', 'error');
      return false;
    }
    await applySession(decoded.session, { announce: false });
    if (announce) toast('Shared session loaded', 'success');
    return true;
  }

  const id = extractShareId(input);
  if (!id) {
    toast('That does not look like a SyncLoom session link.', 'error');
    return false;
  }
  try {
    const response = await fetch(`/api/share/${encodeURIComponent(id)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.message || 'That shared session could not be loaded.');
    await applySession(data.session, { announce: false });
    window.history.replaceState(null, '', `/multi-view?s=${id}`);
    if (announce) toast('Shared session loaded', 'success');
    return true;
  } catch (error) {
    toast(error.message, 'error');
    return false;
  }
}

/* ------------------------------------------------------------------ */
/* Initialisation from the URL                                         */
/* ------------------------------------------------------------------ */

async function initFromUrl() {
  const hash = window.location.hash.replace(/^#/, '');
  if (hash.startsWith('s=')) return loadShare(hash.slice(2), { announce: false });

  const params = new URLSearchParams(window.location.search);
  const shareId = params.get('s');
  if (shareId) return loadShare(shareId, { announce: false });

  const ids = params.getAll('v');
  if (ids.length) {
    const times = params.getAll('t');
    for (let index = 0; index < ids.length; index += 1) {
      const videoId = extractVideoId(ids[index]);
      if (!videoId) continue;
      const cue = parseTimecode(times[index] || '') || 0;
      await addVideo({ videoId, cue }, { silent: true });
    }
    if (state.videos.length) {
      setStatus(`Loaded ${state.videos.length} video(s) from the link.`, 'ok');
      return true;
    }
  }
  return false;
}

/* ------------------------------------------------------------------ */
/* UI bindings                                                         */
/* ------------------------------------------------------------------ */

function openModal(id) {
  const modal = document.getElementById(id);
  if (!modal) return;
  modal.hidden = false;
  document.body.style.overflow = 'hidden';
  modal.querySelector('button, [href]')?.focus();
}

function closeModals() {
  $$('.modal-backdrop').forEach((modal) => { modal.hidden = true; });
  document.body.style.overflow = '';
}

function toggleFullscreen() {
  const target = $('#stage-grid');
  if (!document.fullscreenElement) {
    target.requestFullscreen?.().catch(() => toast('Fullscreen was blocked by the browser.', 'warn'));
  } else {
    document.exitFullscreen?.();
  }
}

function anyPlaying() {
  return state.videos.some((video) => safeCall(video, (player) => player.getPlayerState() === 1, false));
}

function toggleAll() {
  if (anyPlaying()) pauseAll();
  else playAll();
}

function toggleMuteAll() {
  const anyUnmuted = state.videos.some((video) => !video.muted);
  if (anyUnmuted) muteAll();
  else unmuteAll();
}

function toggleLoopAll() {
  state.loopAll = !state.loopAll;
  $('#loop-all-toggle').checked = state.loopAll;
  updateLoopBadge();
  saveSession();
  toast(state.loopAll ? 'Looping all videos' : 'Looping disabled', 'info', 2000);
}

function bindUI() {
  /* tabs */
  $$('[data-tab]').forEach((button) => {
    button.addEventListener('click', () => {
      const name = button.dataset.tab;
      $$('[data-tab]').forEach((other) => other.setAttribute('aria-selected', String(other === button)));
      $$('.tabpanel').forEach((panel) => { panel.hidden = panel.id !== `panel-${name}`; });
      if (name === 'search') $('#search-input')?.focus();
      if (name === 'channel') $('#channel-input')?.focus();
    });
  });

  $('#add-url-btn').addEventListener('click', () => addFromText($('#url-input').value));
  $('#url-input').addEventListener('keydown', (event) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') addFromText($('#url-input').value);
  });
  $('#paste-btn').addEventListener('click', async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) throw new Error('The clipboard is empty.');
      $('#url-input').value = text;
      addFromText(text);
    } catch (error) {
      toast('Clipboard access was refused. Paste with your keyboard instead.', 'warn');
      $('#url-input').focus();
    }
  });

  $('#channel-btn').addEventListener('click', runChannel);
  $('#channel-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); runChannel(); }
  });
  $('#search-btn').addEventListener('click', runSearch);
  $('#search-input').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); runSearch(); }
  });

  $('#clear-all-btn').addEventListener('click', () => {
    if (!state.videos.length) return;
    if (window.confirm(`Remove all ${state.videos.length} videos? The players will be closed.`)) clearAll();
  });

  $('#layout-select').addEventListener('change', (event) => setLayout(event.target.value));

  $('#play-all').addEventListener('click', playAll);
  $('#pause-all').addEventListener('click', () => pauseAll());
  $('#stop-all').addEventListener('click', stopAll);
  $('#sync-all').addEventListener('click', () => syncAll());
  $('#restart-all').addEventListener('click', restartAll);
  $('#mute-all').addEventListener('click', muteAll);
  $('#unmute-all').addEventListener('click', unmuteAll);
  $('#test-audio-btn').addEventListener('click', testAudio);
  $('#test-sync-btn').addEventListener('click', testSync);
  $('#fullscreen-btn').addEventListener('click', toggleFullscreen);

  $('#session-start').addEventListener('click', startSession);
  $('#session-stop').addEventListener('click', () => stopSession('user'));
  $('#session-reset').addEventListener('click', resetSession);
  ['#session-h', '#session-m', '#session-s'].forEach((selector) => {
    $(selector).addEventListener('change', () => saveSession());
  });
  $('#session-loop').addEventListener('change', () => {
    state.session.loop = $('#session-loop').checked;
    saveSession();
  });

  $('#loop-all-toggle').addEventListener('change', (event) => {
    state.loopAll = event.target.checked;
    updateLoopBadge();
    saveSession();
  });
  $('#shared-audio-toggle').addEventListener('change', (event) => {
    state.sharedAudio = event.target.checked;
    if (state.sharedAudio) {
      const firstUnmuted = state.videos.find((video) => !video.muted);
      state.videos.forEach((video) => {
        if (video !== firstUnmuted) setMuted(video, true);
      });
    }
    saveSession();
    toast(state.sharedAudio ? 'Shared audio on: one player stays audible' : 'Shared audio off', 'info', 2200);
  });
  $('#autoplay-toggle').addEventListener('change', (event) => {
    state.autoplay = event.target.checked;
  });
  $('#drift-toggle').addEventListener('change', (event) => {
    state.driftCorrection = event.target.checked;
    toast(state.driftCorrection ? 'Drift correction on' : 'Drift correction off', 'info', 1800);
  });

  $('#session-title').addEventListener('input', (event) => {
    state.title = event.target.value.slice(0, 120);
    saveSession();
  });

  $('#share-btn').addEventListener('click', createShare);
  $('#copy-share-btn').addEventListener('click', async () => {
    const value = $('#share-url').value;
    if (!value) return;
    const ok = await window.SyncLoom.copyText(value);
    toast(ok ? 'Link copied' : 'Copy failed — select the link and copy it manually.', ok ? 'success' : 'warn');
  });
  $('#load-share-btn').addEventListener('click', () => loadShare($('#load-url').value));
  $('#load-url').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') { event.preventDefault(); loadShare($('#load-url').value); }
  });

  $('#help-btn').addEventListener('click', () => openModal('help-modal'));
  $('#shortcuts-btn').addEventListener('click', () => openModal('shortcuts-modal'));
  $$('[data-close-modal]').forEach((button) => button.addEventListener('click', closeModals));
  $$('.modal-backdrop').forEach((backdrop) => {
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) closeModals();
    });
  });

  document.addEventListener('fullscreenchange', () => {
    const button = $('#fullscreen-btn');
    button?.setAttribute('aria-label', document.fullscreenElement ? 'Exit fullscreen' : 'Toggle fullscreen');
  });

  document.addEventListener('keydown', (event) => {
    const tag = (event.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select' || event.target.isContentEditable) return;
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    if (event.key === 'Escape') { closeModals(); return; }
    const key = event.key.toLowerCase();
    if (key === ' ' || event.code === 'Space') { event.preventDefault(); toggleAll(); return; }
    if (key === 's') { syncAll(); return; }
    if (key === 'r') { restartAll(); return; }
    if (key === 'm') { toggleMuteAll(); return; }
    if (key === 'l') { toggleLoopAll(); return; }
    if (key === 'f') { toggleFullscreen(); return; }
    if (key === '?') { openModal('shortcuts-modal'); return; }
    if (/^[1-9]$/.test(key)) setLayout(key);
  });

  window.addEventListener('beforeunload', () => saveSession(true));
}

/* ------------------------------------------------------------------ */
/* Boot                                                                */
/* ------------------------------------------------------------------ */

function init() {
  bindUI();
  applyLayout();
  updateLoopBadge();
  startTicker();
  updateCounts();
  initFromUrl().then((loaded) => {
    if (loaded) {
      saveSession();
      return;
    }
    offerRestore();
    if (!state.videos.length) setStatus('Ready. Add a video to begin.', '');
  });
}

init();
