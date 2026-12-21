import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractVideoId,
  extractStartOffset,
  parseTimecode,
  formatClock,
  normalizeVideoInput,
  watchUrl,
} from '../../shared/youtube.js';

const ID = 'dQw4w9WgXcQ';

test('extracts ids from every supported URL shape', () => {
  const cases = [
    `https://www.youtube.com/watch?v=${ID}`,
    `https://youtube.com/watch?v=${ID}&t=42`,
    `https://m.youtube.com/watch?v=${ID}`,
    `https://music.youtube.com/watch?v=${ID}`,
    `https://youtu.be/${ID}`,
    `https://youtu.be/${ID}?t=1m2s`,
    `https://www.youtube.com/shorts/${ID}`,
    `https://www.youtube.com/live/${ID}`,
    `https://www.youtube.com/embed/${ID}`,
    `https://www.youtube.com/v/${ID}`,
    `https://www.youtube-nocookie.com/embed/${ID}`,
    `https://www.youtube.com/watch?feature=share&v=${ID}`,
    `  ${ID}  `,
  ];
  for (const input of cases) {
    assert.equal(extractVideoId(input), ID, `failed for ${input}`);
  }
});

test('rejects invalid ids and lookalike hosts', () => {
  const cases = [
    '',
    null,
    undefined,
    'not a video',
    'https://example.com/watch?v=dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=too-short',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQextra',
    'https://evil-youtube.com/watch?v=dQw4w9WgXcQ',
    'javascript:alert(1)',
  ];
  for (const input of cases) {
    assert.equal(extractVideoId(input), null, `should reject ${String(input)}`);
  }
});

test('parses start offsets in seconds and clock notation', () => {
  assert.equal(extractStartOffset(`https://youtu.be/${ID}?t=42`), 42);
  assert.equal(extractStartOffset(`https://youtu.be/${ID}?t=1m2s`), 62);
  assert.equal(extractStartOffset(`https://youtu.be/${ID}?t=1h2m3s`), 3723);
  assert.equal(extractStartOffset(`https://youtu.be/${ID}`), null);
  assert.equal(extractStartOffset(''), null);
});

test('parseTimecode accepts ms, clock and hour forms', () => {
  assert.equal(parseTimecode('12.5'), 12.5);
  assert.equal(parseTimecode('0:12.500'), 12.5);
  assert.equal(parseTimecode('1:02'), 62);
  assert.equal(parseTimecode('1:02:03'), 3723);
  assert.equal(parseTimecode(' 0:00.001 '), 0.001);
  assert.equal(parseTimecode(''), null);
  assert.equal(parseTimecode('abc'), null);
  assert.equal(parseTimecode('-4'), null);
  assert.equal(parseTimecode('1:99'), null);
  assert.equal(parseTimecode('1:02:99'), null);
});

test('formatClock renders stable timestamps', () => {
  assert.equal(formatClock(0), '0:00');
  assert.equal(formatClock(12.4), '0:12');
  assert.equal(formatClock(62), '1:02');
  assert.equal(formatClock(3723), '1:02:03');
  assert.equal(formatClock(12.3456, { millis: true }), '0:12.346');
  assert.equal(formatClock(-5), '0:00');
  assert.equal(formatClock(Number.NaN), '0:00');
});

test('normalizeVideoInput reports a usable result object', () => {
  const ok = normalizeVideoInput(`https://www.youtube.com/watch?v=${ID}&t=90`);
  assert.equal(ok.ok, true);
  assert.equal(ok.videoId, ID);
  assert.equal(ok.startAt, 90);

  const bad = normalizeVideoInput('https://example.com/nope');
  assert.equal(bad.ok, false);
  assert.equal(typeof bad.error, 'string');
  assert.ok(bad.error.length > 0);
});

test('watchUrl builds a clean link', () => {
  assert.equal(watchUrl(ID), `https://www.youtube.com/watch?v=${ID}`);
  assert.equal(watchUrl(ID, 30), `https://www.youtube.com/watch?v=${ID}&t=30s`);
});
