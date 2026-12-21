import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSession, MAX_VIDEOS, SESSION_VERSION } from '../../shared/session.js';

const base = () => ({
  version: SESSION_VERSION,
  title: 'Comparison',
  layout: '4',
  loopAll: false,
  sharedAudio: true,
  session: { durationSec: 600, loop: true },
  videos: [
    { videoId: 'dQw4w9WgXcQ', cue: 12.4, volume: 80, rate: 1, loop: false, title: 'A' },
    { videoId: 'aqz-KE-bpKQ', cue: 5.05, volume: 100, rate: 1.25, loop: true },
  ],
});

test('accepts a well-formed session and normalises fields', () => {
  const result = validateSession(base());
  assert.equal(result.ok, true);
  assert.equal(result.value.videos.length, 2);
  assert.equal(result.value.videos[0].cue, 12.4);
  assert.equal(result.value.videos[1].rate, 1.25);
  assert.equal(result.value.layout, '4');
  assert.equal(result.value.session.durationSec, 600);
});

test('normalises an unsupported layout to auto', () => {
  const payload = base();
  payload.layout = '7';
  const result = validateSession(payload);
  assert.equal(result.ok, true);
  assert.equal(result.value.layout, 'auto');
});

test('keeps every supported layout', () => {
  for (const layout of ['auto', '1', '2', '3', '4', '5', '6', '8', '9', '12', '16']) {
    const payload = base();
    payload.layout = layout;
    const result = validateSession(payload);
    assert.equal(result.ok, true);
    assert.equal(result.value.layout, layout);
  }
});

test('rejects a session from an unknown version', () => {
  const payload = base();
  payload.version = 99;
  const result = validateSession(payload);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((message) => /version/i.test(message)));
});

test('rejects an invalid video id', () => {
  const payload = base();
  payload.videos[0].videoId = 'nope';
  const result = validateSession(payload);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((message) => /video/i.test(message)));
});

test('clamps a cue outside the allowed range', () => {
  const low = base();
  low.videos[0].cue = -3;
  assert.equal(validateSession(low).value.videos[0].cue, 0);

  const high = base();
  high.videos[0].cue = 999_999;
  const clamped = validateSession(high).value.videos[0].cue;
  assert.ok(clamped > 0 && clamped <= 86_400);
});

test('normalises an unsupported playback rate to 1', () => {
  const payload = base();
  payload.videos[1].rate = 3;
  const result = validateSession(payload);
  assert.equal(result.ok, true);
  assert.equal(result.value.videos[1].rate, 1);
});

test('rejects an empty stage and too many videos', () => {
  const empty = base();
  empty.videos = [];
  assert.equal(validateSession(empty).ok, false);

  const many = base();
  many.videos = Array.from({ length: MAX_VIDEOS + 1 }, () => ({ videoId: 'dQw4w9WgXcQ', cue: 0 }));
  const result = validateSession(many);
  assert.equal(result.ok, false);
  assert.ok(result.errors.some((message) => /16|too many/i.test(message)));
});

test('clamps an invalid session length and rejects non-objects', () => {
  const payload = base();
  payload.session.durationSec = -1;
  const result = validateSession(payload);
  assert.equal(result.ok, true);
  assert.equal(result.value.session.durationSec, 0);
  assert.equal(validateSession(null).ok, false);
  assert.equal(validateSession('nope').ok, false);
  assert.equal(validateSession({}).ok, false);
});

test('truncates an over-long title instead of failing', () => {
  const payload = base();
  payload.title = 'x'.repeat(400);
  const result = validateSession(payload);
  assert.equal(result.ok, true);
  assert.ok(result.value.title.length <= 120);
});
