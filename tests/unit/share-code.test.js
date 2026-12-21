import test from 'node:test';
import assert from 'node:assert/strict';
import { decodeShare, encodeShare, shareUrl } from '../../shared/share-code.js';

const session = {
  version: 1,
  title: 'Cue study',
  layout: '4',
  loopAll: true,
  sharedAudio: false,
  session: { durationSec: 600, loop: true },
  videos: [
    { videoId: 'dQw4w9WgXcQ', cue: 12.5, volume: 80, rate: 1, loop: false },
    { videoId: 'aqz-KE-bpKQ', cue: 5, volume: 40, rate: 1.5, loop: true },
  ],
};

test('encode and decode round-trip keeps order, cues and settings', () => {
  const code = encodeShare(session);
  assert.match(code, /^v1\.[A-Za-z0-9_-]+$/);

  const decoded = decodeShare(code);
  assert.equal(decoded.ok, true);
  assert.equal(decoded.session.title, 'Cue study');
  assert.equal(decoded.session.layout, '4');
  assert.equal(decoded.session.loopAll, true);
  assert.equal(decoded.session.session.durationSec, 600);
  assert.deepEqual(
    decoded.session.videos.map((video) => video.videoId),
    ['dQw4w9WgXcQ', 'aqz-KE-bpKQ'],
  );
  assert.equal(decoded.session.videos[0].cue, 12.5);
  assert.equal(decoded.session.videos[1].rate, 1.5);
  assert.equal(decoded.session.videos[1].loop, true);
  assert.equal(decoded.session.videos[1].volume, 40);
});

test('share URL puts the payload in the fragment so no server storage is needed', () => {
  const url = shareUrl('https://example.com/', session);
  assert.ok(url.startsWith('https://example.com/multi-view#s=v1.'));
  const code = url.split('#s=')[1];
  assert.equal(decodeShare(code).ok, true);
});

test('damaged, foreign and empty codes are rejected with a reason', () => {
  assert.equal(decodeShare('').ok, false);
  assert.equal(decodeShare('not-a-code').ok, false);
  assert.match(decodeShare('v2.abc').errors[0], /version/);

  const broken = `v1.${Buffer.from('{"v":1,"vids":').toString('base64url')}`;
  const result = decodeShare(broken);
  assert.equal(result.ok, false);
  assert.match(result.errors[0], /damaged/);
});

test('codes carrying invalid sessions fail validation instead of loading', () => {
  const bad = `v1.${Buffer.from(
    JSON.stringify({ v: 1, vids: [{ i: 'too-short', c: 0 }], s: {}, l: 'auto' }),
  ).toString('base64url')}`;
  const result = decodeShare(bad);
  assert.equal(result.ok, false);
  assert.ok(result.errors.length > 0);
});
